import React from 'react';
import { ComplexityReport, TraceStep } from '../types';
import { Icon } from './Icon';

interface ComplexityPaneProps {
  report: ComplexityReport;
  activeStep: TraceStep | null;
  comparePairId?: string;
  onCompare?: () => void;
  teachingSummary?: string;
}

const GrowthChart: React.FC<{ report: ComplexityReport }> = ({ report }) => {
  const samples = report.growthSamples;
  if (samples.length < 2) {
    return (
      <div className="empty-hint small">
        Define an integer input like <code>int n = 6;</code> to plot live growth as n scales.
      </div>
    );
  }
  const W = 320;
  const H = 152;
  const padL = 36;
  const padR = 16;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const minN = samples[0].n;
  const maxN = samples[samples.length - 1].n;
  const maxOps = Math.max(...samples.map((s) => s.ops), 1);

  const xOf = (n: number) => padL + ((n - minN) / Math.max(1, maxN - minN)) * plotW;
  const yOf = (ops: number) => padT + plotH - (ops / maxOps) * plotH;

  const measuredPath = samples
    .map((s, i) => `${i === 0 ? 'M' : 'L'} ${xOf(s.n).toFixed(1)} ${yOf(s.ops).toFixed(1)}`)
    .join(' ');

  return (
    <div className="growth-chart-wrap">
      <div className="chart-title">
        Measured Steps T({report.inputVarName || 'n'}) vs Input Size
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="growth-svg">
        {[0, 0.5, 1].map((t) => {
          const y = padT + plotH * (1 - t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} className="chart-grid" />
              <text x={padL - 5} y={y + 3} textAnchor="end" className="chart-axis-text">
                {Math.round(maxOps * t)}
              </text>
            </g>
          );
        })}
        <path d={measuredPath} fill="none" className="chart-measured" />
        {samples.map((s) => (
          <g key={s.n}>
            <circle cx={xOf(s.n)} cy={yOf(s.ops)} r={4.5} className="chart-dot" />
            <text x={xOf(s.n)} y={H - 8} textAnchor="middle" className="chart-axis-text">
              {s.n}
            </text>
          </g>
        ))}
        <text x={padL + 6} y={padT + 10} textAnchor="start" className="chart-badge-text">
          {report.timeBigO}
        </text>
      </svg>
    </div>
  );
};

export const ComplexityPane: React.FC<ComplexityPaneProps> = ({
  report,
  activeStep,
  comparePairId,
  onCompare,
  teachingSummary,
}) => {
  const ops = activeStep?.ops;

  return (
    <section className="pane complexity-pane">
      <div className="pane-header">
        <div className="pane-title">
          <Icon name="speed" size={17} />
          <span>Time &amp; Space Big-O</span>
        </div>
        {comparePairId && onCompare && (
          <button type="button" className="clay-btn sm accent" onClick={onCompare}>
            <Icon name="compare_arrows" size={15} />
            <span>Compare</span>
          </button>
        )}
      </div>

      <div className="complexity-body">
        <div className="bigo-row">
          <div className="bigo-card time">
            <div className="bigo-label">
              <Icon name="timer" size={14} /> Time
            </div>
            <div className="bigo-value">{report.timeBigO}</div>
            <div className="bigo-sub">{report.timeClass}</div>
            <div className="bigo-formula">{report.timeFormula}</div>
            <ul className="bigo-steps">
              {report.timeSteps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </div>

          <div className="bigo-card space">
            <div className="bigo-label">
              <Icon name="database" size={14} /> Space
            </div>
            <div className="bigo-value">{report.spaceBigO}</div>
            <div className="bigo-sub">{report.spaceClass}</div>
            <div className="bigo-formula">{report.spaceFormula}</div>
            <ul className="bigo-steps">
              {report.spaceSteps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          </div>
        </div>

        {ops && (
          <div className="op-counters">
            <div className="op-chip total"><span>Total Ops</span><b>{ops.total}</b></div>
            <div className="op-chip"><span>Loops</span><b>{ops.loopIterations}</b></div>
            <div className="op-chip"><span>Compares</span><b>{ops.comparisons}</b></div>
            <div className="op-chip"><span>Math</span><b>{ops.arithmetic}</b></div>
            <div className="op-chip"><span>Assigns</span><b>{ops.assignments}</b></div>
            <div className="op-chip"><span>Calls</span><b>{ops.functionCalls}</b></div>
            <div className="op-chip"><span>I/O</span><b>{ops.ioOps}</b></div>
            <div className="op-chip"><span>Depth</span><b>{activeStep?.callDepth ?? 0}</b></div>
          </div>
        )}

        <GrowthChart report={report} />

        {teachingSummary && (
          <div className="teaching-note">
            <Icon name="lightbulb" size={15} filled />
            <span>{teachingSummary}</span>
          </div>
        )}
      </div>
    </section>
  );
};
