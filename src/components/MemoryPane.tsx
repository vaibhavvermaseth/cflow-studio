import React from 'react';
import { TraceStep } from '../types';
import { Icon } from './Icon';

interface MemoryPaneProps {
  activeStep: TraceStep | null;
  finalStdout: string;
  exitCode: number | null;
  compact?: boolean;
}

export const MemoryPane: React.FC<MemoryPaneProps> = ({
  activeStep,
  finalStdout,
  exitCode,
  compact = false,
}) => {
  const stack = activeStep?.stack ?? [];
  const stdoutNow = activeStep?.stdout ?? '';

  return (
    <section className={`pane memory-pane ${compact ? 'compact' : ''}`}>
      <div className="pane-header">
        <div className="pane-title">
          <Icon name="layers" size={17} />
          <span>Memory &amp; Stack</span>
        </div>
        {activeStep && (
          <div className="byte-badges">
            <span className="pill byte">
              <Icon name="memory" size={13} /> {activeStep.totalBytes} B
            </span>
            <span className="pill subtle">Peak {activeStep.peakBytes} B</span>
          </div>
        )}
      </div>

      <div className="memory-scroll">
        {stack.length === 0 ? (
          <div className="empty-hint">Press Play to inspect live stack frames and variables.</div>
        ) : (
          <div className="stack-list">
            {[...stack].reverse().map((frame, revIdx) => {
              const isTop = revIdx === 0;
              return (
                <div key={frame.id} className={`stack-frame ${isTop ? 'top' : ''}`}>
                  <div className="frame-header">
                    <span className="frame-name">
                      {frame.functionName}({frame.args})
                    </span>
                    <span className="frame-meta">
                      {frame.frameBytes} B • L{frame.line}
                    </span>
                  </div>
                  <div className="var-grid">
                    {frame.variables.length === 0 ? (
                      <div className="muted-sm">No local variables yet</div>
                    ) : (
                      frame.variables.map((v) => (
                        <div
                          key={`${frame.id}-${v.name}`}
                          className={`var-card ${v.changed ? 'changed' : ''}`}
                        >
                          <div className="var-top">
                            <span className="var-name">{v.name}</span>
                            <span className="var-size">{v.bytes}B</span>
                          </div>
                          <div className="var-val">{v.value}</div>
                          {v.isArray && v.arrayValues && (
                            <div className="array-cells">
                              {v.arrayValues.map((av, idx) => (
                                <span key={idx} className="arr-cell" title={`${v.name}[${idx}]`}>
                                  <small>{idx}</small>
                                  <b>{av}</b>
                                </span>
                              ))}
                            </div>
                          )}
                          <div className="var-type">
                            {v.type} • {v.address}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="console-box">
          <div className="console-header">
            <Icon name="terminal" size={14} />
            <span>Output</span>
            {exitCode !== null && activeStep?.event === 'end' && (
              <span className={`exit-pill ${exitCode === 0 ? 'ok' : 'err'}`}>
                exit {exitCode}
              </span>
            )}
          </div>
          <pre className="console-out">
            {stdoutNow || (activeStep?.event === 'end' ? finalStdout : '') || '(waiting for printf…)'}
          </pre>
        </div>
      </div>
    </section>
  );
};
