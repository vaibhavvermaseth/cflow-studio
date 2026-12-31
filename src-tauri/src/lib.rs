use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::Instant;
use tauri::{AppHandle, Emitter, State};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

struct PtyState {
    sessions: Mutex<HashMap<u32, PtySession>>,
}

#[derive(Clone, Serialize)]
struct PtyOutputPayload {
    id: u32,
    data: String,
}

#[derive(Clone, Serialize)]
struct PtyExitPayload {
    id: u32,
}

#[derive(Clone, Serialize, Deserialize)]
struct NativeDiagnostic {
    line: u32,
    severity: String,
    message: String,
    source: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolchainInfo {
    available: bool,
    os: String,
    gcc_version: Option<String>,
    gpp_version: Option<String>,
    gdb_version: Option<String>,
    python_version: Option<String>,
    node_version: Option<String>,
    java_version: Option<String>,
    python_cmd: String,
}

const PY_TRACER_SRC: &str = include_str!("../../server/py_tracer.py");
const JS_TRACER_SRC: &str = include_str!("../../server/js_tracer.mjs");

#[derive(Clone, Serialize, Deserialize, Default)]
struct RawFrame {
    level: u32,
    func: String,
    file: String,
    line: u32,
}

#[derive(Clone, Serialize, Deserialize, Default)]
struct RawVar {
    name: String,
    #[serde(rename = "type")]
    var_type: String,
    value: String,
    bytes: u32,
}

#[derive(Clone, Serialize, Deserialize, Default)]
struct RawTraceStep {
    line: u32,
    func: String,
    frames: Vec<RawFrame>,
    vars: Vec<RawVar>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeRunResult {
    ok: bool,
    compile_error: bool,
    runtime_label: String,
    stdout: String,
    stderr: String,
    exit_code: Option<i32>,
    diagnostics: Vec<NativeDiagnostic>,
    raw_steps: Vec<RawTraceStep>,
    truncated: bool,
    missing_inputs: u32,
    prompt_stdout: String,
    duration_ms: u64,
}

fn clear_appimage_env(cmd: &mut Command) {
    if std::env::var_os("APPDIR").is_some() {
        for key in [
            "PYTHONHOME",
            "PYTHONPATH",
            "PYTHONDONTWRITEBYTECODE",
            "LD_LIBRARY_PATH",
            "APPDIR",
            "APPIMAGE",
            "GIO_MODULE_DIR",
            "GI_TYPELIB_PATH",
            "GDK_PIXBUF_MODULE_FILE",
            "GTK_PATH",
            "QT_PLUGIN_PATH",
            "GST_PLUGIN_SYSTEM_PATH",
            "GST_PLUGIN_SYSTEM_PATH_1_0",
        ] {
            cmd.env_remove(key);
        }
    }
}

fn silent_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    clear_appimage_env(&mut cmd);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

fn probe_version(program: &str, args: &[&str]) -> Option<String> {
    let out = silent_command(program).args(args).output().ok()?;
    if !out.status.success() && out.stdout.is_empty() && out.stderr.is_empty() {
        return None;
    }
    let text = if !out.stdout.is_empty() {
        String::from_utf8_lossy(&out.stdout).to_string()
    } else {
        String::from_utf8_lossy(&out.stderr).to_string()
    };
    let line = text.lines().next()?.trim().to_string();
    if line.is_empty() {
        None
    } else {
        Some(line)
    }
}

fn find_python() -> (String, Option<String>) {
    let candidates: &[(&str, &[&str])] = if cfg!(target_os = "windows") {
        &[("python", &["--version"]), ("py", &["-3", "--version"]), ("python3", &["--version"])]
    } else {
        &[("python3", &["--version"]), ("python", &["--version"])]
    };
    for (bin, args) in candidates {
        if let Some(ver) = probe_version(bin, args) {
            if ver.contains("Python") {
                return ((*bin).to_string(), Some(ver));
            }
        }
    }
    (if cfg!(target_os = "windows") { "python" } else { "python3" }.to_string(), None)
}

fn parse_gcc_diagnostics(stderr: &str) -> Vec<NativeDiagnostic> {
    let mut out = Vec::new();
    for raw in stderr.lines() {
        if let Some(idx) = raw.find(".c:") {
            let rest = &raw[idx + 3..];
            parse_line_diag(rest, &mut out);
        } else if let Some(idx) = raw.find(".cpp:") {
            let rest = &raw[idx + 5..];
            parse_line_diag(rest, &mut out);
        }
    }
    out
}

fn parse_line_diag(rest: &str, out: &mut Vec<NativeDiagnostic>) {
    let parts: Vec<&str> = rest.splitn(4, ':').collect();
    if parts.len() >= 3 {
        if let Ok(line_no) = parts[0].trim().parse::<u32>() {
            let (sev_raw, msg_raw) = if parts.len() == 4 && parts[1].trim().chars().all(|c| c.is_ascii_digit()) {
                (parts[2].trim().to_lowercase(), parts[3].trim())
            } else {
                (parts[1].trim().to_lowercase(), parts[2].trim())
            };
            let sev = if sev_raw.contains("warning") {
                "warning"
            } else if sev_raw.contains("note") {
                "info"
            } else {
                "error"
            };
            out.push(NativeDiagnostic {
                line: line_no,
                severity: sev.to_string(),
                message: msg_raw.to_string(),
                source: "gcc".to_string(),
            });
        }
    }
}

fn parse_generic_diagnostics(stderr: &str) -> Vec<NativeDiagnostic> {
    let trimmed = stderr.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let last_line = trimmed.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or(trimmed);
    let mut line_no = 1u32;
    for chunk in trimmed.split("line ") {
        let digits: String = chunk.chars().take_while(|c| c.is_ascii_digit()).collect();
        if let Ok(n) = digits.parse::<u32>() {
            if n > 0 {
                line_no = n;
                break;
            }
        }
    }
    vec![NativeDiagnostic {
        line: line_no,
        severity: "error".to_string(),
        message: last_line.trim().chars().take(220).collect(),
        source: "native".to_string(),
    }]
}

fn run_with_stdin(program: &str, args: &[String], cwd: &PathBuf, stdin_text: &str) -> Result<(String, String, Option<i32>), String> {
    let mut child = silent_command(program)
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to run {}: {}", program, e))?;

    if let Some(mut stdin) = child.stdin.take() {
        if !stdin_text.is_empty() {
            let _ = stdin.write_all(stdin_text.as_bytes());
            if !stdin_text.ends_with('\n') {
                let _ = stdin.write_all(b"\n");
            }
        }
    }

    let output = child.wait_with_output().map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&output.stdout).chars().take(65_536).collect();
    let stderr = String::from_utf8_lossy(&output.stderr).chars().take(65_536).collect();
    Ok((stdout, stderr, output.status.code()))
}

fn extract_java_class(code: &str) -> String {
    let tokens: Vec<&str> = code.split_whitespace().collect();
    for i in 0..tokens.len().saturating_sub(1) {
        if tokens[i] == "class" {
            let name: String = tokens[i + 1]
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
                .collect();
            if !name.is_empty() {
                return name;
            }
        }
    }
    "Main".to_string()
}

#[tauri::command]
fn native_detect_toolchain() -> ToolchainInfo {
    let (py_cmd, py_ver) = find_python();
    let gcc_ver = probe_version("gcc", &["--version"]);
    let gpp_ver = probe_version("g++", &["--version"]);
    let gdb_ver = probe_version("gdb", &["--version"]);
    let node_ver = probe_version("node", &["-v"]);
    let java_ver = probe_version("java", &["-version"]);
    let available = gcc_ver.is_some()
        || gpp_ver.is_some()
        || py_ver.is_some()
        || node_ver.is_some()
        || java_ver.is_some();

    ToolchainInfo {
        available,
        os: std::env::consts::OS.to_string(),
        gcc_version: gcc_ver,
        gpp_version: gpp_ver,
        gdb_version: gdb_ver,
        python_version: py_ver,
        node_version: node_ver,
        java_version: java_ver,
        python_cmd: py_cmd,
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TracerPacket {
    ok: bool,
    stdout: String,
    stderr: String,
    error_line: Option<u32>,
    exit_code: Option<i32>,
    raw_steps: Vec<RawTraceStep>,
    truncated: Option<bool>,
    #[serde(default)]
    missing_inputs: u32,
    #[serde(default)]
    prompt_stdout: String,
}

fn parse_tracer_packet(stdout: &str) -> Option<TracerPacket> {
    let marker = "__CFLOW_TRACE__";
    let idx = stdout.find(marker)?;
    serde_json::from_str::<TracerPacket>(&stdout[idx + marker.len()..]).ok()
}

fn extract_quoted_field(line: &str, key: &str) -> Option<String> {
    let needle = format!("{}=\"", key);
    let start = line.find(&needle)? + needle.len();
    let mut out = String::new();
    let mut chars = line[start..].chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            if let Some(esc) = chars.next() {
                match esc {
                    'n' => out.push('\n'),
                    't' => out.push('\t'),
                    'r' => out.push('\r'),
                    '"' => out.push('"'),
                    '\\' => out.push('\\'),
                    other => out.push(other),
                }
            }
        } else if c == '"' {
            return Some(out);
        } else {
            out.push(c);
        }
    }
    None
}

fn parse_mi_vars(payload: &str) -> Vec<RawVar> {
    let mut vars = Vec::new();
    let mut rest = payload;
    while let Some(idx) = rest.find("{name=\"") {
        let sub = &rest[idx..];
        let end = sub.find('}').unwrap_or(sub.len());
        let chunk = &sub[..end];
        if let Some(name) = extract_quoted_field(chunk, "name") {
            let var_type = extract_quoted_field(chunk, "type").unwrap_or_else(|| "int".to_string());
            let value = extract_quoted_field(chunk, "value").unwrap_or_else(|| "?".to_string());
            let bytes = if var_type.contains('*') { 8 } else if var_type.contains("double") || var_type.contains("long") { 8 } else if var_type.contains("char") { 1 } else { 4 };
            vars.push(RawVar { name, var_type, value, bytes });
        }
        rest = &sub[end.min(sub.len())..];
        if rest.is_empty() || vars.len() >= 20 { break; }
    }
    vars
}

fn run_gdb_mi_trace(bin_path: &PathBuf, src_base: &str, cwd: &PathBuf, stdin_text: &str, max_steps: usize) -> Vec<RawTraceStep> {
    use std::io::{BufRead, BufReader};
    let stdin_file = cwd.join("stdin.txt");
    let _ = fs::write(&stdin_file, if stdin_text.ends_with('\n') || stdin_text.is_empty() { stdin_text.to_string() } else { format!("{}\n", stdin_text) });

    let mut gdb = match silent_command("gdb")
        .args(["--quiet", "--nx", "--interpreter=mi2", &bin_path.to_string_lossy()])
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(c) => c,
        Err(_) => return Vec::new(),
    };

    let mut gdb_in = match gdb.stdin.take() { Some(s) => s, None => { let _ = gdb.kill(); return Vec::new(); } };
    let gdb_out = match gdb.stdout.take() { Some(s) => s, None => { let _ = gdb.kill(); return Vec::new(); } };
    let mut reader = BufReader::new(gdb_out);
    let mut seq = 1u32;

    let mut send_wait_done = |cmd: &str| -> String {
        let tok = seq;
        seq += 1;
        let _ = writeln!(gdb_in, "{}{}", tok, cmd);
        let _ = gdb_in.flush();
        let prefix = format!("{}^", tok);
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) | Err(_) => return String::new(),
                Ok(_) => {
                    if line.starts_with(&prefix) {
                        return line.clone();
                    }
                }
            }
        }
    };

    let mut wait_stopped = |reader: &mut BufReader<std::process::ChildStdout>| -> Option<(String, String, u32, bool)> {
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) | Err(_) => return None,
                Ok(_) => {
                    let t = line.trim();
                    if t.starts_with("*stopped") {
                        let reason = extract_quoted_field(t, "reason").unwrap_or_default();
                        let file = extract_quoted_field(t, "file").unwrap_or_default();
                        let func = extract_quoted_field(t, "func").unwrap_or_else(|| "main".to_string());
                        let ln = extract_quoted_field(t, "line").and_then(|s| s.parse::<u32>().ok()).unwrap_or(1);
                        let exited = reason.starts_with("exited") || reason == "signal-received";
                        return Some((file, func, ln, exited));
                    }
                }
            }
        }
    };

    let _ = send_wait_done("-gdb-set pagination off");
    let _ = send_wait_done("-gdb-set confirm off");
    let _ = send_wait_done("-gdb-set debuginfod enabled off");
    let _ = send_wait_done("-gdb-set startup-with-shell on");
    let _ = send_wait_done(&format!("-gdb-set args < {}", stdin_file.to_string_lossy()));
    let _ = send_wait_done("-break-insert main");
    let _ = writeln!(gdb_in, "{}-exec-run", seq);
    seq += 1;
    let _ = gdb_in.flush();

    let mut cur = match wait_stopped(&mut reader) {
        Some(s) if !s.3 => s,
        _ => { let _ = gdb.kill(); return Vec::new(); }
    };

    let mut steps = Vec::new();
    for _ in 0..max_steps {
        let in_user = cur.0.ends_with(src_base);
        if in_user {
            let vars_payload = {
                let tok = seq;
                seq += 1;
                let _ = writeln!(gdb_in, "{}-stack-list-variables --all-values", tok);
                let _ = gdb_in.flush();
                let prefix = format!("{}^", tok);
                let mut line = String::new();
                loop {
                    line.clear();
                    match reader.read_line(&mut line) {
                        Ok(0) | Err(_) => break String::new(),
                        Ok(_) => if line.starts_with(&prefix) { break line; },
                    }
                }
            };
            steps.push(RawTraceStep {
                line: cur.2,
                func: cur.1.clone(),
                frames: vec![RawFrame { level: 0, func: cur.1.clone(), file: src_base.to_string(), line: cur.2 }],
                vars: parse_mi_vars(&vars_payload),
            });
        }
        let step_cmd = if in_user { "-exec-step" } else { "-exec-finish" };
        let _ = writeln!(gdb_in, "{}{}", seq, step_cmd);
        seq += 1;
        let _ = gdb_in.flush();
        match wait_stopped(&mut reader) {
            Some(s) if !s.3 => cur = s,
            _ => break,
        }
    }
    let _ = writeln!(gdb_in, "-gdb-exit");
    let _ = gdb.kill();
    steps
}

#[tauri::command]
fn native_run_code(code: String, language: String, stdin: String) -> NativeRunResult {
    let start = Instant::now();
    let tmp = match tempfile::tempdir() {
        Ok(t) => t,
        Err(e) => {
            return NativeRunResult {
                ok: false,
                compile_error: true,
                runtime_label: "Native Runner".to_string(),
                stdout: String::new(),
                stderr: e.to_string(),
                exit_code: None,
                diagnostics: vec![NativeDiagnostic {
                    line: 1,
                    severity: "error".to_string(),
                    message: e.to_string(),
                    source: "native".to_string(),
                }],
                raw_steps: vec![],
                truncated: false,
                missing_inputs: 0,
                prompt_stdout: String::new(),
                duration_ms: 0,
            }
        }
    };
    let cwd = tmp.path().to_path_buf();

    let result = match language.as_str() {
        "c" | "cpp" => {
            let is_cpp = language == "cpp";
            let compiler = if is_cpp { "g++" } else { "gcc" };
            let ext = if is_cpp { "cpp" } else { "c" };
            let std_flag = if is_cpp { "-std=c++17" } else { "-std=c11" };
            let src_name = format!("prog.{}", ext);
            let src_path = cwd.join(&src_name);
            let bin_name = if cfg!(target_os = "windows") { "prog.exe" } else { "prog" };
            let bin_path = cwd.join(bin_name);
            let _ = fs::write(&src_path, &code);

            let comp_args = vec![
                "-g".to_string(),
                "-O0".to_string(),
                std_flag.to_string(),
                "-Wall".to_string(),
                "-Wextra".to_string(),
                "-o".to_string(),
                bin_path.to_string_lossy().to_string(),
                src_path.to_string_lossy().to_string(),
                "-lm".to_string(),
            ];
            match silent_command(compiler).args(&comp_args).current_dir(&cwd).output() {
                Err(e) => NativeRunResult {
                    ok: false,
                    compile_error: true,
                    runtime_label: format!("{} missing", compiler.to_uppercase()),
                    stdout: String::new(),
                    stderr: format!("{} is not installed on this computer ({}).", compiler, e),
                    exit_code: None,
                    diagnostics: vec![NativeDiagnostic {
                        line: 1,
                        severity: "error".to_string(),
                        message: format!("{} compiler not found — install GCC/MinGW or WSL.", compiler),
                        source: "native".to_string(),
                    }],
                    raw_steps: vec![],
                    truncated: false,
                    missing_inputs: 0,
                    prompt_stdout: String::new(),
                    duration_ms: start.elapsed().as_millis() as u64,
                },
                Ok(comp) if !comp.status.success() => {
                    let stderr = String::from_utf8_lossy(&comp.stderr).to_string();
                    let diags = parse_gcc_diagnostics(&stderr);
                    NativeRunResult {
                        ok: false,
                        compile_error: true,
                        runtime_label: format!("{} (Native)", compiler.to_uppercase()),
                        stdout: String::new(),
                        stderr: stderr.clone(),
                        exit_code: comp.status.code(),
                        diagnostics: if diags.is_empty() {
                            parse_generic_diagnostics(&stderr)
                        } else {
                            diags
                        },
                        raw_steps: vec![],
                        truncated: false,
                        missing_inputs: 0,
                        prompt_stdout: String::new(),
                        duration_ms: start.elapsed().as_millis() as u64,
                    }
                }
                Ok(comp) => {
                    let warn_stderr = String::from_utf8_lossy(&comp.stderr).to_string();
                    let warnings = parse_gcc_diagnostics(&warn_stderr);
                    match run_with_stdin(&bin_path.to_string_lossy(), &[], &cwd, &stdin) {
                        Ok((stdout, stderr, exit_code)) => {
                            let has_gdb = probe_version("gdb", &["--version"]).is_some();
                            let raw_steps = if has_gdb {
                                run_gdb_mi_trace(&bin_path, &src_name, &cwd, &stdin, 220)
                            } else {
                                Vec::new()
                            };
                            let label = if !raw_steps.is_empty() {
                                format!("{} + GDB (Native)", compiler.to_uppercase())
                            } else {
                                format!("{} (Native)", compiler.to_uppercase())
                            };
                            NativeRunResult {
                                ok: true,
                                compile_error: false,
                                runtime_label: label,
                                stdout,
                                stderr,
                                exit_code,
                                diagnostics: warnings,
                                truncated: raw_steps.len() >= 220,
                                raw_steps,
                                missing_inputs: 0,
                                prompt_stdout: String::new(),
                                duration_ms: start.elapsed().as_millis() as u64,
                            }
                        }
                        Err(err) => NativeRunResult {
                            ok: false,
                            compile_error: false,
                            runtime_label: format!("{} (Native)", compiler.to_uppercase()),
                            stdout: String::new(),
                            stderr: err.clone(),
                            exit_code: None,
                            diagnostics: parse_generic_diagnostics(&err),
                            raw_steps: vec![],
                            truncated: false,
                            missing_inputs: 0,
                            prompt_stdout: String::new(),
                            duration_ms: start.elapsed().as_millis() as u64,
                        },
                    }
                }
            }
        }
        "python" => {
            let (py_cmd, _) = find_python();
            let src_path = cwd.join("prog.py");
            let tracer_path = cwd.join("py_tracer.py");
            let _ = fs::write(&src_path, &code);
            let _ = fs::write(&tracer_path, PY_TRACER_SRC);
            let args = if py_cmd == "py" {
                vec!["-3".to_string(), tracer_path.to_string_lossy().to_string(), src_path.to_string_lossy().to_string()]
            } else {
                vec![tracer_path.to_string_lossy().to_string(), src_path.to_string_lossy().to_string()]
            };
            match run_with_stdin(&py_cmd, &args, &cwd, &stdin) {
                Ok((stdout, stderr, exit_code)) => {
                    if let Some(pkt) = parse_tracer_packet(&stdout) {
                        let ok = pkt.ok || pkt.missing_inputs > 0;
                        let diags = if ok {
                            vec![]
                        } else {
                            vec![NativeDiagnostic {
                                line: pkt.error_line.unwrap_or(1),
                                severity: "error".to_string(),
                                message: pkt.stderr.clone(),
                                source: "native".to_string(),
                            }]
                        };
                        NativeRunResult {
                            ok,
                            compile_error: !ok,
                            runtime_label: "Python (settrace)".to_string(),
                            stdout: pkt.stdout,
                            stderr: pkt.stderr,
                            exit_code: if pkt.missing_inputs > 0 { None } else { pkt.exit_code },
                            diagnostics: diags,
                            truncated: pkt.truncated.unwrap_or(false),
                            raw_steps: pkt.raw_steps,
                            missing_inputs: pkt.missing_inputs,
                            prompt_stdout: pkt.prompt_stdout,
                            duration_ms: start.elapsed().as_millis() as u64,
                        }
                    } else {
                        let ok = exit_code.unwrap_or(1) == 0;
                        NativeRunResult {
                            ok,
                            compile_error: !ok,
                            runtime_label: "Python (Native)".to_string(),
                            stdout,
                            stderr: stderr.clone(),
                            exit_code,
                            diagnostics: if ok { vec![] } else { parse_generic_diagnostics(&stderr) },
                            raw_steps: vec![],
                            truncated: false,
                            missing_inputs: 0,
                            prompt_stdout: String::new(),
                            duration_ms: start.elapsed().as_millis() as u64,
                        }
                    }
                }
                Err(e) => NativeRunResult {
                    ok: false,
                    compile_error: true,
                    runtime_label: "Python missing".to_string(),
                    stdout: String::new(),
                    stderr: e.clone(),
                    exit_code: None,
                    diagnostics: parse_generic_diagnostics(&e),
                    raw_steps: vec![],
                    truncated: false,
                    missing_inputs: 0,
                    prompt_stdout: String::new(),
                    duration_ms: start.elapsed().as_millis() as u64,
                },
            }
        }
        "javascript" => {
            let src_path = cwd.join("prog.js");
            let tracer_path = cwd.join("js_tracer.mjs");
            let _ = fs::write(&src_path, &code);
            let _ = fs::write(cwd.join("stdin.txt"), &stdin);
            let _ = fs::write(&tracer_path, JS_TRACER_SRC);
            let args = vec![tracer_path.to_string_lossy().to_string(), src_path.to_string_lossy().to_string()];
            match run_with_stdin("node", &args, &cwd, &stdin) {
                Ok((stdout, stderr, exit_code)) => {
                    if let Some(pkt) = parse_tracer_packet(&stdout) {
                        let diags = if pkt.ok {
                            vec![]
                        } else {
                            vec![NativeDiagnostic {
                                line: pkt.error_line.unwrap_or(1),
                                severity: "error".to_string(),
                                message: pkt.stderr.clone(),
                                source: "native".to_string(),
                            }]
                        };
                        NativeRunResult {
                            ok: pkt.ok,
                            compile_error: !pkt.ok,
                            runtime_label: "Node.js (inspector)".to_string(),
                            stdout: pkt.stdout,
                            stderr: pkt.stderr,
                            exit_code: pkt.exit_code,
                            diagnostics: diags,
                            truncated: pkt.truncated.unwrap_or(false),
                            raw_steps: pkt.raw_steps,
                            missing_inputs: 0,
                            prompt_stdout: String::new(),
                            duration_ms: start.elapsed().as_millis() as u64,
                        }
                    } else {
                        let ok = exit_code.unwrap_or(1) == 0;
                        NativeRunResult {
                            ok,
                            compile_error: !ok,
                            runtime_label: "Node.js (Native)".to_string(),
                            stdout,
                            stderr: stderr.clone(),
                            exit_code,
                            diagnostics: if ok { vec![] } else { parse_generic_diagnostics(&stderr) },
                            raw_steps: vec![],
                            truncated: false,
                            missing_inputs: 0,
                            prompt_stdout: String::new(),
                            duration_ms: start.elapsed().as_millis() as u64,
                        }
                    }
                }
                Err(e) => NativeRunResult {
                    ok: false,
                    compile_error: true,
                    runtime_label: "Node.js missing".to_string(),
                    stdout: String::new(),
                    stderr: e.clone(),
                    exit_code: None,
                    diagnostics: parse_generic_diagnostics(&e),
                    raw_steps: vec![],
                    truncated: false,
                    missing_inputs: 0,
                    prompt_stdout: String::new(),
                    duration_ms: start.elapsed().as_millis() as u64,
                },
            }
        }
        "java" => {
            let cls = extract_java_class(&code);
            let src_path = cwd.join(format!("{}.java", cls));
            let _ = fs::write(&src_path, &code);
            let args = vec![src_path.to_string_lossy().to_string()];
            match run_with_stdin("java", &args, &cwd, &stdin) {
                Ok((stdout, stderr, exit_code)) => {
                    let ok = exit_code.unwrap_or(1) == 0;
                    NativeRunResult {
                        ok,
                        compile_error: !ok,
                        runtime_label: "Java (Native)".to_string(),
                        stdout,
                        stderr: stderr.clone(),
                        exit_code,
                        diagnostics: if ok { vec![] } else { parse_generic_diagnostics(&stderr) },
                        raw_steps: vec![],
                        truncated: false,
                        missing_inputs: 0,
                        prompt_stdout: String::new(),
                        duration_ms: start.elapsed().as_millis() as u64,
                    }
                }
                Err(e) => NativeRunResult {
                    ok: false,
                    compile_error: true,
                    runtime_label: "Java missing".to_string(),
                    stdout: String::new(),
                    stderr: e.clone(),
                    exit_code: None,
                    diagnostics: parse_generic_diagnostics(&e),
                    raw_steps: vec![],
                    truncated: false,
                    missing_inputs: 0,
                    prompt_stdout: String::new(),
                    duration_ms: start.elapsed().as_millis() as u64,
                },
            }
        }
        _ => NativeRunResult {
            ok: false,
            compile_error: true,
            runtime_label: "Native Runner".to_string(),
            stdout: String::new(),
            stderr: format!("Unsupported language: {}", language),
            exit_code: None,
            diagnostics: vec![],
            raw_steps: vec![],
            truncated: false,
            missing_inputs: 0,
            prompt_stdout: String::new(),
            duration_ms: start.elapsed().as_millis() as u64,
        },
    };
    result
}

#[tauri::command]
fn pty_spawn(
    app: AppHandle,
    state: State<'_, PtyState>,
    id: u32,
    cols: u16,
    rows: u16,
    cwd: Option<String>,
) -> Result<String, String> {
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.max(4),
            cols: cols.max(10),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("openpty failed: {}", e))?;

    let mut cmd = if cfg!(target_os = "windows") {
        let mut c = CommandBuilder::new("powershell.exe");
        c.arg("-NoLogo");
        c
    } else {
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".to_string());
        let mut c = CommandBuilder::new(shell);
        c.arg("-i");
        c
    };

    if let Some(dir) = cwd {
        if !dir.trim().is_empty() && PathBuf::from(&dir).is_dir() {
            cmd.cwd(dir);
        }
    }
    if std::env::var_os("APPDIR").is_some() {
        for key in [
            "PYTHONHOME",
            "PYTHONPATH",
            "PYTHONDONTWRITEBYTECODE",
            "LD_LIBRARY_PATH",
            "APPDIR",
            "APPIMAGE",
            "GIO_MODULE_DIR",
            "GI_TYPELIB_PATH",
            "GDK_PIXBUF_MODULE_FILE",
            "GTK_PATH",
            "QT_PLUGIN_PATH",
            "GST_PLUGIN_SYSTEM_PATH",
            "GST_PLUGIN_SYSTEM_PATH_1_0",
        ] {
            cmd.env_remove(key);
        }
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");

    let child = pair.slave.spawn_command(cmd).map_err(|e| format!("spawn shell failed: {}", e))?;
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    {
        let mut guard = state.sessions.lock().map_err(|_| "pty mutex poisoned")?;
        if let Some(mut old) = guard.remove(&id) {
            let _ = old.child.kill();
        }
        guard.insert(id, PtySession { master: pair.master, writer, child });
    }

    let app_clone = app.clone();
    thread::spawn(move || {
        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let data = String::from_utf8_lossy(&buf[..n]).to_string();
                    let _ = app_clone.emit("pty-output", PtyOutputPayload { id, data });
                }
                Err(_) => break,
            }
        }
        let _ = app_clone.emit("pty-exit", PtyExitPayload { id });
    });

    Ok(if cfg!(target_os = "windows") {
        "PowerShell (ConPTY)".to_string()
    } else {
        "OS Shell (PTY)".to_string()
    })
}

#[tauri::command]
fn pty_write(state: State<'_, PtyState>, id: u32, data: String) -> Result<(), String> {
    let mut guard = state.sessions.lock().map_err(|_| "pty mutex poisoned")?;
    if let Some(sess) = guard.get_mut(&id) {
        sess.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
        let _ = sess.writer.flush();
    }
    Ok(())
}

#[tauri::command]
fn pty_resize(state: State<'_, PtyState>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    let guard = state.sessions.lock().map_err(|_| "pty mutex poisoned")?;
    if let Some(sess) = guard.get(&id) {
        sess.master
            .resize(PtySize {
                rows: rows.max(4),
                cols: cols.max(10),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn pty_kill(state: State<'_, PtyState>, id: u32) -> Result<(), String> {
    let mut guard = state.sessions.lock().map_err(|_| "pty mutex poisoned")?;
    if let Some(mut sess) = guard.remove(&id) {
        let _ = sess.child.kill();
    }
    Ok(())
}

#[tauri::command]
fn native_read_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| e.to_string())
}

#[tauri::command]
fn native_write_file(path: String, content: String) -> Result<usize, String> {
    if let Some(parent) = PathBuf::from(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, content.as_bytes()).map_err(|e| e.to_string())?;
    Ok(content.len())
}

#[tauri::command]
fn native_save_run_file(file_name: String, content: String) -> Result<String, String> {
    let safe_name: String = file_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-' || *c == '.')
        .collect();
    let final_name = if safe_name.is_empty() { "main.py".to_string() } else { safe_name };
    let dir = std::env::temp_dir().join("cflow-studio-run");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join(final_name);
    fs::write(&target, content.as_bytes()).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(PtyState { sessions: Mutex::new(HashMap::new()) })
        .invoke_handler(tauri::generate_handler![
            native_detect_toolchain,
            native_run_code,
            pty_spawn,
            pty_write,
            pty_resize,
            pty_kill,
            native_read_file,
            native_write_file,
            native_save_run_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running CFlow Studio");
}
