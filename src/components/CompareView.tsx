import React, { useEffect, useState } from 'react';
import { traceC } from '../engine';
import { findProblemById } from '../generator/problemBank';
import { TraceResult } from '../types';
import { FlowchartPane } from './FlowchartPane';
import { Icon } from './Icon';

interface CompareViewProps {
  leftId: string;
  rightId: string;
  onClose: () => void;
  preferGCC: boolean;
  bridgeUrl: string;
}

const CompareGrowthOverlay: React.FC<{
  left: TraceResult;
  right: TraceResult;
  leftTitle: string;
  rightTitle: string;
}> = ({ left, right, leftTitle, rightTitle }) => {
  const ls = left.complexity.growthSamples;
  const rs = right.complexity.growthSamples;
  const allN = Array.from(new Set([...ls.map((p) => p.n), ...rs.map((p) => p.n)])).sort((a, b) => a - b);
  if (allN.length < 2) return null;

  const W = 720;
  const H = 180;
  const padL = 44;
  const padR = 24;
  const padT = 18;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const minN = allN[0];
  const maxN = allN[allN.length - 1];
  const maxOps = Math.max(...ls.map((p) => p.ops), ...rs.map((p) => p.ops), 1);

  const xOf = (n: number) => padL + ((n - minN) / Math.max(1, maxN - minN)) * plotW;
  const yOf = (ops: number) => padT + plotH - (ops / maxOps) * plotH;

  const makePath = (pts: { n: number; ops: number }[]) =>
    pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xOf(p.n).toFixed(1)} ${yOf(p.ops).toFixed(1)}`).join(' ');

  return (
    <div className="compare-chart-card clay-surface">
      <div className="compare-chart-head">
        <span><Icon name="bolt" size={16} filled /> Measured Operations as <code>n</code> Grows</span>
        <div className="compare-legend">
          <span><i style={{ background: '#0a84ff' }} /> {leftTitle} ({left.complexity.timeBigO})</span>
          <span><i style={{ background: '#ff375f' }} /> {rightTitle} ({right.complexity.timeBigO})</span>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="compare-svg">
        {[0, 0.5, 1].map((t) => {
          const y = padT + plotH * (1 - t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} className="chart-grid" />
              <text x={padL - 6} y={y + 3} textAnchor="end" className="chart-axis-text">
                {Math.round(maxOps * t)}
              </text>
            </g>
          );
        })}
        {ls.length > 0 && <path d={makePath(ls)} fill="none" stroke="#0a84ff" strokeWidth="3.2" strokeLinecap="round" />}
        {rs.length > 0 && <path d={makePath(rs)} fill="none" stroke="#ff375f" strokeWidth="3.2" strokeLinecap="round" />}
        {ls.map((p) => (
          <circle key={`l${p.n}`} cx={xOf(p.n)} cy={yOf(p.ops)} r={4.5} fill="#0a84ff" />
        ))}
        {rs.map((p) => (
          <circle key={`r${p.n}`} cx={xOf(p.n)} cy={yOf(p.ops)} r={4.5} fill="#ff375f" />
        ))}
        {allN.map((n) => (
          <text key={`x${n}`} x={xOf(n)} y={H - 8} textAnchor="middle" className="chart-axis-text">
            n={n}
          </text>
        ))}
      </svg>
    </div>
  );
};

export const CompareView: React.FC<CompareViewProps> = ({
  leftId,
  rightId,
  onClose,
  preferGCC,
  bridgeUrl,
}) => {
  const leftProb = findProblemById(leftId) ?? findProblemById('fibonacci-iterative')!;
  const rightProb = findProblemById(rightId) ?? findProblemById('fibonacci-recursive')!;

  const [leftRes, setLeftRes] = useState<TraceResult | null>(null);
  const [rightRes, setRightRes] = useState<TraceResult | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      traceC(leftProb.code, { preferGCC, bridgeUrl, maxSteps: 300 }),
      traceC(rightProb.code, { preferGCC, bridgeUrl, maxSteps: 300 }),
    ]).then(([l, r]) => {
      if (!active) return;
      setLeftRes(l);
      setRightRes(r);
      setStepIdx(0);
    });
    return () => { active = false; };
  }, [leftProb.code, rightProb.code, preferGCC, bridgeUrl]);

  const maxSteps = Math.max(leftRes?.steps.length ?? 0, rightRes?.steps.length ?? 0);

  useEffect(() => {
    if (!playing || maxSteps === 0) return;
    const timer = window.setInterval(() => {
      setStepIdx((prev) => {
        if (prev >= maxSteps - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 420);
    return () => window.clearInterval(timer);
  }, [playing, maxSteps]);

  const lStep = leftRes ? leftRes.steps[Math.min(stepIdx, Math.max(0, leftRes.steps.length - 1))] ?? null : null;
  const rStep = rightRes ? rightRes.steps[Math.min(stepIdx, Math.max(0, rightRes.steps.length - 1))] ?? null : null;

  return (
    <div className="compare-overlay">
      <div className="compare-header clay-bar">
        <button type="button" className="clay-btn sm" onClick={onClose}>
          <Icon name="arrow_back" size={16} /> Back
        </button>
        <h2>Iterative vs Recursive</h2>
        <div className="compare-transport">
          <button type="button" className="clay-icon-btn sm" onClick={() => { setPlaying(false); setStepIdx(0); }}>
            <Icon name="replay" size={16} />
          </button>
          <button type="button" className="clay-icon-btn sm" onClick={() => setStepIdx((s) => Math.max(0, s - 1))}>
            <Icon name="skip_previous" size={18} filled />
          </button>
          <button type="button" className="clay-play-btn sm" onClick={() => setPlaying((p) => !p)}>
            <Icon name={playing ? 'pause' : 'play_arrow'} size={18} filled />
          </button>
          <button type="button" className="clay-icon-btn sm" onClick={() => setStepIdx((s) => Math.min(maxSteps - 1, s + 1))}>
            <Icon name="skip_next" size={18} filled />
          </button>
          <span className="step-counter">{stepIdx + 1} / {Math.max(1, maxSteps)}</span>
        </div>
      </div>

      {!leftRes || !rightRes ? (
        <div className="compare-loading">Compiling &amp; tracing both implementations…</div>
      ) : (
        <div className="compare-scroll">
          <div className="compare-grid">
            <div className="compare-col clay-surface iter">
              <div className="compare-col-head">
                <div>
                  <h3>{leftProb.title}</h3>
                  <div className="compare-badges">
                    <span className="pill ok">Time {leftRes.complexity.timeBigO}</span>
                    <span className="pill ok">Space {leftRes.complexity.spaceBigO}</span>
                  </div>
                </div>
                <div className="compare-metrics">
                  <div><small>Ops</small><b>{lStep?.ops.total ?? 0}</b></div>
                  <div><small>Stack</small><b>{lStep?.stackBytes ?? 0}B</b></div>
                  <div><small>Depth</small><b>{lStep?.callDepth ?? 0}</b></div>
                </div>
              </div>
              <div className="compare-narration">{lStep?.narration}</div>
              <div className="compare-flow">
                <FlowchartPane flowgraphs={leftRes.flowgraphs} activeStep={lStep} compact isPlaying={playing} speed={1.5} />
              </div>
            </div>

            <div className="compare-col clay-surface rec">
              <div className="compare-col-head">
                <div>
                  <h3>{rightProb.title}</h3>
                  <div className="compare-badges">
                    <span className="pill danger">Time {rightRes.complexity.timeBigO}</span>
                    <span className="pill warn">Space {rightRes.complexity.spaceBigO}</span>
                  </div>
                </div>
                <div className="compare-metrics">
                  <div><small>Ops</small><b>{rStep?.ops.total ?? 0}</b></div>
                  <div><small>Stack</small><b>{rStep?.stackBytes ?? 0}B</b></div>
                  <div><small>Depth</small><b>{rStep?.callDepth ?? 0}</b></div>
                </div>
              </div>
              <div className="compare-narration">{rStep?.narration}</div>
              <div className="compare-flow">
                <FlowchartPane flowgraphs={rightRes.flowgraphs} activeStep={rStep} compact defaultView="calltree" isPlaying={playing} speed={1.5} />
              </div>
            </div>
          </div>

          <CompareGrowthOverlay
            left={leftRes}
            right={rightRes}
            leftTitle={leftProb.title}
            rightTitle={rightProb.title}
          />
        </div>
      )}
    </div>
  );
};
