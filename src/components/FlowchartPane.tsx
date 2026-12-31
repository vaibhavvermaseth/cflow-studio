import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CallTreeNode, FlowGraph, FlowNode, TraceStep } from '../types';
import { Icon } from './Icon';

interface FlowchartPaneProps {
  flowgraphs: Record<string, FlowGraph>;
  activeStep: TraceStep | null;
  compact?: boolean;
  defaultView?: 'flowchart' | 'calltree';
  isPlaying?: boolean;
  speed?: number;
}

function renderNodeShape(node: FlowNode, isActive: boolean, isVisited: boolean) {
  const { x, y, width: w, height: h, shape } = node;
  if (node.sublabel === '__merge__') {
    return (
      <circle
        cx={x + w / 2}
        cy={y + h / 2}
        r={4.5}
        className={`cfg-merge ${isActive ? 'active' : ''}`}
      />
    );
  }
  const cls = `cfg-shape cfg-${shape} ${isActive ? 'active' : isVisited ? 'visited' : ''}`;
  switch (shape) {
    case 'start':
    case 'end':
      return <rect x={x} y={y} width={w} height={h} rx={h / 2} ry={h / 2} className={cls} />;
    case 'decision': {
      const cx = x + w / 2;
      const cy = y + h / 2;
      return (
        <polygon
          points={`${cx},${y} ${x + w},${cy} ${cx},${y + h} ${x},${cy}`}
          className={cls}
        />
      );
    }
    case 'io': {
      const skew = 12;
      return (
        <polygon
          points={`${x + skew},${y} ${x + w},${y} ${x + w - skew},${y + h} ${x},${y + h}`}
          className={cls}
        />
      );
    }
    default:
      return <rect x={x} y={y} width={w} height={h} rx={12} ry={12} className={cls} />;
  }
}

interface TreeLayoutNode extends CallTreeNode {
  x: number;
  y: number;
}

function layoutCallTree(nodes: CallTreeNode[]): { placed: TreeLayoutNode[]; width: number; height: number } {
  if (nodes.length === 0) return { placed: [], width: 320, height: 180 };
  const childrenMap = new Map<number | null, CallTreeNode[]>();
  for (const n of nodes) {
    const arr = childrenMap.get(n.parentId) ?? [];
    arr.push(n);
    childrenMap.set(n.parentId, arr);
  }
  const leafW = 112;
  const rowH = 74;
  let nextX = 0;
  const placedMap = new Map<number, TreeLayoutNode>();

  const dfs = (n: CallTreeNode, depth: number): number => {
    const kids = childrenMap.get(n.id) ?? [];
    let cx = 0;
    if (kids.length === 0) {
      cx = nextX * leafW + leafW / 2;
      nextX++;
    } else {
      const xs = kids.map((k) => dfs(k, depth + 1));
      cx = (xs[0] + xs[xs.length - 1]) / 2;
    }
    placedMap.set(n.id, { ...n, x: cx, y: 40 + depth * rowH });
    return cx;
  };

  const roots = childrenMap.get(null) ?? [nodes[0]];
  roots.forEach((r) => dfs(r, 0));

  const placed = Array.from(placedMap.values());
  const maxDepth = Math.max(...placed.map((p) => p.depth), 0);
  const width = Math.max(320, nextX * leafW + 40);
  const height = Math.max(190, (maxDepth + 1) * rowH + 64);
  return { placed, width, height };
}

export const FlowchartPane: React.FC<FlowchartPaneProps> = ({
  flowgraphs,
  activeStep,
  compact = false,
  defaultView = 'flowchart',
  isPlaying = false,
  speed = 1,
}) => {
  const funcNames = useMemo(() => Object.keys(flowgraphs), [flowgraphs]);
  const [selectedFunc, setSelectedFunc] = useState<string>('main');
  const [viewMode, setViewMode] = useState<'flowchart' | 'calltree'>(defaultView);
  const [userZoom, setUserZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [stageSize, setStageSize] = useState({ w: 600, h: 420 });
  const [followMode, setFollowMode] = useState(true);
  const [dragging, setDragging] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const visitedNodesRef = useRef<Set<string>>(new Set());
  const visitedEdgesRef = useRef<Set<string>>(new Set());

  const hasRecursionTree = (activeStep?.callTree.length ?? 0) > 1;

  // Measure visible stage area for exact auto-fit & camera centering math
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        setStageSize({ w: rect.width, h: rect.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Re-engage Follow Camera automatically whenever Play is pressed
  useEffect(() => {
    if (isPlaying) {
      setFollowMode(true);
      setPan({ x: 0, y: 0 });
      setUserZoom(1);
    }
  }, [isPlaying]);

  useEffect(() => {
    if (activeStep?.functionName && flowgraphs[activeStep.functionName]) {
      setSelectedFunc(activeStep.functionName);
    } else if (!flowgraphs[selectedFunc] && funcNames[0]) {
      setSelectedFunc(funcNames[0]);
    }
  }, [activeStep?.functionName, flowgraphs, funcNames, selectedFunc]);

  const fg: FlowGraph = flowgraphs[selectedFunc] ??
    flowgraphs['main'] ??
    Object.values(flowgraphs)[0] ?? {
      funcName: 'main',
      nodes: [],
      edges: [],
      width: 300,
      height: 180,
    };

  const activeEdge = useMemo(() => {
    if (!activeStep?.prevNodeId || !activeStep?.nodeId) return null;
    if (activeStep.prevNodeId === activeStep.nodeId) return null;
    return (
      fg.edges.find(
        (e) =>
          e.from === activeStep.prevNodeId &&
          e.to === activeStep.nodeId &&
          (!activeStep.edgeLabel || e.label === activeStep.edgeLabel)
      ) ??
      fg.edges.find((e) => e.from === activeStep.prevNodeId && e.to === activeStep.nodeId) ??
      fg.edges.find((e) => e.to === activeStep.nodeId) ??
      null
    );
  }, [fg.edges, activeStep?.prevNodeId, activeStep?.nodeId, activeStep?.edgeLabel]);

  // Track visited nodes & traversed breadcrumb edges
  useEffect(() => {
    if (!activeStep || activeStep.stepIndex === 0) {
      visitedNodesRef.current = new Set();
      visitedEdgesRef.current = new Set();
    }
    if (activeStep?.nodeId) {
      visitedNodesRef.current.add(activeStep.nodeId);
    }
    if (activeEdge?.id) {
      visitedEdgesRef.current.add(activeEdge.id);
    }
  }, [activeStep?.stepIndex, activeStep?.nodeId, activeEdge?.id]);

  const treeLayout = useMemo(
    () => layoutCallTree(activeStep?.callTree ?? []),
    [activeStep?.callTree]
  );

  const contentW = viewMode === 'calltree' ? treeLayout.width : Math.max(120, fg.width);
  const contentH = viewMode === 'calltree' ? treeLayout.height : Math.max(120, fg.height);

  // Overview fit scale (drops low enough to fit even short stacked mobile panes without clipping)
  const fitScale = Math.max(
    0.18,
    Math.min((stageSize.w - 28) / contentW, (stageSize.h - 24) / contentH, 1.18)
  );

  // Determine whether camera is currently zoomed in & following the active node
  const isEndStep = activeStep?.event === 'end';
  const cameraFollowActive =
    followMode &&
    !dragging &&
    !!activeStep &&
    !isEndStep &&
    (isPlaying || activeStep.stepIndex > 0);

  // Compute exact smooth camera target (tx, ty, scale) using origin (0, 0)
  const { tx, ty, scale } = useMemo(() => {
    if (cameraFollowActive && viewMode === 'flowchart') {
      const node = fg.nodes.find((n) => n.id === activeStep?.nodeId);
      if (node) {
        const targetNodeW = Math.max(node.width, 148);
        const focusByW = (stageSize.w * 0.42) / targetNodeW;
        const focusByH = (stageSize.h * 0.46) / Math.max(node.height, 44);
        const focusScale = Math.min(1.68, Math.max(0.75, Math.min(focusByW, focusByH))) * userZoom;
        const cx = node.x + node.width / 2;
        const cy = node.y + node.height / 2;
        // Blend slightly from previous node for smoother cinematic look-ahead
        const prevNode = activeStep?.prevNodeId
          ? fg.nodes.find((n) => n.id === activeStep.prevNodeId)
          : null;
        const focusX = prevNode ? prevNode.x + prevNode.width / 2 + (cx - (prevNode.x + prevNode.width / 2)) * 0.85 : cx;
        const focusY = prevNode ? prevNode.y + prevNode.height / 2 + (cy - (prevNode.y + prevNode.height / 2)) * 0.85 : cy;
        return {
          scale: focusScale,
          tx: stageSize.w / 2 - focusX * focusScale + pan.x,
          ty: stageSize.h / 2 - focusY * focusScale + pan.y,
        };
      }
    }

    if (cameraFollowActive && viewMode === 'calltree') {
      const tNode = treeLayout.placed.find((n) => n.id === activeStep?.activeCallNodeId);
      if (tNode) {
        const focusScale = Math.min(1.45, Math.max(1.0, stageSize.w / 460)) * userZoom;
        return {
          scale: focusScale,
          tx: stageSize.w / 2 - tNode.x * focusScale + pan.x,
          ty: stageSize.h / 2 - tNode.y * focusScale + pan.y,
        };
      }
    }

    // Overview fit centered cleanly in stage
    const s = fitScale * userZoom;
    return {
      scale: s,
      tx: stageSize.w / 2 - (contentW / 2) * s + pan.x,
      ty: stageSize.h / 2 - (contentH / 2) * s + pan.y,
    };
  }, [
    cameraFollowActive,
    viewMode,
    fg.nodes,
    treeLayout.placed,
    activeStep?.nodeId,
    activeStep?.prevNodeId,
    activeStep?.activeCallNodeId,
    stageSize.w,
    stageSize.h,
    contentW,
    contentH,
    fitScale,
    userZoom,
    pan.x,
    pan.y,
  ]);

  const traceDurMs = Math.min(540, Math.max(180, Math.round(480 / speed)));
  const camDurMs = Math.min(560, Math.max(220, Math.round(520 / speed)));

  const resetView = () => {
    setFollowMode(false);
    setUserZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const toggleFollow = () => {
    setFollowMode((prev) => {
      const next = !prev;
      if (next) {
        setPan({ x: 0, y: 0 });
        setUserZoom(1);
      }
      return next;
    });
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    setDragging(true);
    dragRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
      // User manually dragged — pause Follow Camera so we don't fight them
      if (followMode) setFollowMode(false);
    }
    setPan({ x: dragRef.current.px + dx, y: dragRef.current.py + dy });
  };
  const onPointerUp = () => {
    setDragging(false);
    dragRef.current = null;
  };

  const markerId = compact ? 'cmp' : 'main';

  return (
    <section className={`pane flowchart-pane clay-panel ${compact ? 'compact' : ''}`}>
      <div className="pane-header">
        <div className="pane-title">
          <Icon name={viewMode === 'calltree' ? 'hub' : 'account_tree'} size={16} />
          <span>{viewMode === 'calltree' ? 'Call Tree' : 'Flowchart'}</span>
          {funcNames.length > 1 && viewMode === 'flowchart' && (
            <div className="func-tabs">
              {funcNames.map((fn) => (
                <button
                  key={fn}
                  type="button"
                  className={`mini-tab ${selectedFunc === fn ? 'active' : ''}`}
                  onClick={() => setSelectedFunc(fn)}
                >
                  {fn}()
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="pane-actions">
          <button
            type="button"
            className={`clay-btn xs ${followMode ? 'active' : ''}`}
            aria-pressed={followMode}
            onClick={toggleFollow}
            title={followMode ? 'Follow Camera ON — glides along the active node' : 'Follow Camera OFF — click to zoom & follow execution'}
          >
            <Icon name={followMode ? 'videocam' : 'videocam_off'} size={14} filled={followMode} />
            <span>Follow</span>
          </button>
          {hasRecursionTree && (
            <button
              type="button"
              className={`clay-btn xs ${viewMode === 'calltree' ? 'active' : ''}`}
              onClick={() => setViewMode((v) => (v === 'flowchart' ? 'calltree' : 'flowchart'))}
            >
              <Icon name={viewMode === 'calltree' ? 'account_tree' : 'hub'} size={14} />
              <span>{viewMode === 'calltree' ? 'Flow' : 'Tree'}</span>
            </button>
          )}
          <button
            type="button"
            className="clay-icon-btn xs"
            onClick={() => {
              setFollowMode(false);
              setUserZoom((z) => Math.max(0.5, Number((z - 0.18).toFixed(2))));
            }}
            title="Zoom out"
          >
            <Icon name="remove" size={15} />
          </button>
          <button
            type="button"
            className="clay-icon-btn xs"
            onClick={() => setUserZoom((z) => Math.min(2.4, Number((z + 0.18).toFixed(2))))}
            title="Zoom in"
          >
            <Icon name="add" size={15} />
          </button>
          <button type="button" className="clay-icon-btn xs" onClick={resetView} title="Show full overview">
            <Icon name="fit_screen" size={15} />
          </button>
        </div>
      </div>

      <div
        ref={stageRef}
        className={`svg-stage camera-stage ${cameraFollowActive ? 'is-following' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            setFollowMode(false);
            setUserZoom((z) => Math.min(2.4, Math.max(0.45, z - e.deltaY * 0.001)));
          }
        }}
      >
        {fg.nodes.length === 0 ? (
          <div className="empty-hint">Press Run to generate the live flowchart.</div>
        ) : (
          <div
            className="camera-rig"
            style={{
              width: `${contentW}px`,
              height: `${contentH}px`,
              transform: `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`,
              transition: dragging
                ? 'none'
                : `transform ${camDurMs}ms cubic-bezier(0.22, 1, 0.36, 1)`,
            }}
          >
            {viewMode === 'calltree' ? (
              <svg
                width={contentW}
                height={contentH}
                viewBox={`0 0 ${treeLayout.width} ${treeLayout.height}`}
                className="cfg-svg"
              >
                {treeLayout.placed.map((node) => {
                  if (node.parentId === null) return null;
                  const parent = treeLayout.placed.find((p) => p.id === node.parentId);
                  if (!parent) return null;
                  const isAct = activeStep?.activeCallNodeId === node.id;
                  const d = `M ${parent.x} ${parent.y + 18} C ${parent.x} ${(parent.y + node.y) / 2}, ${node.x} ${(parent.y + node.y) / 2}, ${node.x} ${node.y - 18}`;
                  return (
                    <g key={`t_${node.id}`}>
                      <path d={d} className={`tree-edge ${isAct ? 'active' : ''}`} fill="none" />
                      {isAct && (
                        <path
                          key={`tr_${activeStep?.stepIndex}_${node.id}`}
                          d={d}
                          pathLength="100"
                          fill="none"
                          className="cfg-trace-stroke"
                          style={{ animationDuration: `${traceDurMs}ms` }}
                        />
                      )}
                    </g>
                  );
                })}
                {treeLayout.placed.map((node) => {
                  const isAct = activeStep?.activeCallNodeId === node.id;
                  return (
                    <g key={node.id} transform={`translate(${node.x}, ${node.y})`}>
                      <rect
                        x={-48}
                        y={-18}
                        width={96}
                        height={36}
                        rx={12}
                        className={`tree-node ${node.status} ${isAct ? 'active' : ''}`}
                      />
                      <text y={-2} textAnchor="middle" className="cfg-text small">
                        {node.label}
                      </text>
                      <text y={11} textAnchor="middle" className="cfg-subtext">
                        {node.status === 'done' ? `= ${node.returnValue}` : node.status}
                      </text>
                    </g>
                  );
                })}
              </svg>
            ) : (
              <svg
                width={contentW}
                height={contentH}
                viewBox={`0 0 ${fg.width} ${fg.height}`}
                className="cfg-svg"
              >
                <defs>
                  <marker
                    id={`arrow-${markerId}-${fg.funcName}`}
                    markerWidth="7"
                    markerHeight="7"
                    refX="6"
                    refY="3.5"
                    orient="auto"
                  >
                    <path d="M 0 0 L 7 3.5 L 0 7 z" fill="var(--edge-base)" />
                  </marker>
                  <marker
                    id={`arrow-visited-${markerId}-${fg.funcName}`}
                    markerWidth="7"
                    markerHeight="7"
                    refX="6"
                    refY="3.5"
                    orient="auto"
                  >
                    <path d="M 0 0 L 7 3.5 L 0 7 z" fill="var(--accent)" fillOpacity="0.65" />
                  </marker>
                  <marker
                    id={`arrow-active-${markerId}-${fg.funcName}`}
                    markerWidth="8"
                    markerHeight="8"
                    refX="7"
                    refY="4"
                    orient="auto"
                  >
                    <path d="M 0 0 L 8 4 L 0 8 z" fill="var(--accent)" />
                  </marker>
                </defs>

                {/* Base + visited breadcrumb edges */}
                {fg.edges.map((e) => {
                  const isActive = activeEdge?.id === e.id;
                  const isVisited = visitedEdgesRef.current.has(e.id);
                  return (
                    <g key={e.id}>
                      <path
                        d={e.path}
                        fill="none"
                        className={`cfg-edge ${e.kind ?? 'normal'} ${isVisited ? 'visited' : ''} ${isActive ? 'active' : ''}`}
                        markerEnd={`url(#${
                          isActive
                            ? `arrow-active-${markerId}-${fg.funcName}`
                            : isVisited
                            ? `arrow-visited-${markerId}-${fg.funcName}`
                            : `arrow-${markerId}-${fg.funcName}`
                        })`}
                      />
                      {e.label && (
                        <text
                          x={e.labelX}
                          y={e.labelY}
                          textAnchor="middle"
                          className={`cfg-edge-label ${e.kind ?? ''} ${isActive ? 'active' : ''}`}
                        >
                          {e.label}
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* Animated draw-on path trace + crisp token dot along active edge */}
                {activeEdge && (
                  <g key={`trace-${activeStep?.stepIndex}-${activeEdge.id}`}>
                    <path
                      d={activeEdge.path}
                      pathLength="100"
                      fill="none"
                      className="cfg-trace-stroke"
                      style={{ animationDuration: `${traceDurMs}ms` }}
                    />
                    <circle r={4.5} fill="var(--surface-elev)" stroke="var(--accent)" strokeWidth="2.5">
                      <animateMotion dur={`${traceDurMs}ms`} fill="freeze" path={activeEdge.path} />
                    </circle>
                  </g>
                )}

                {/* Nodes (spotlight staging: softly dim unvisited nodes while Follow Camera is zoomed in) */}
                {fg.nodes.map((node) => {
                  const isActive = activeStep?.nodeId === node.id;
                  const isVisited = visitedNodesRef.current.has(node.id);
                  if (node.sublabel === '__merge__') {
                    return <g key={node.id}>{renderNodeShape(node, isActive, isVisited)}</g>;
                  }
                  const dimmed = cameraFollowActive && !isActive && !isVisited;
                  return (
                    <g
                      key={node.id}
                      className={`cfg-node-group ${isActive ? 'is-active' : dimmed ? 'is-dimmed' : ''}`}
                    >
                      {renderNodeShape(node, isActive, isVisited)}
                      <text
                        x={node.x + node.width / 2}
                        y={node.y + node.height / 2 + 4}
                        textAnchor="middle"
                        className={`cfg-text ${isActive ? 'active' : ''}`}
                      >
                        {node.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
          </div>
        )}
      </div>

      <div className="pane-footer">
        <span className="legend-dot active" /> Active
        <span className="legend-dot visited" /> Traced path
        <span className="legend-dot loop" /> Loop
        <span className="spacer" />
        <span className="muted-sm">
          {cameraFollowActive ? `Tracking · ${Math.round(scale * 100)}%` : `Overview · ${Math.round(scale * 100)}%`}
        </span>
      </div>
    </section>
  );
};
