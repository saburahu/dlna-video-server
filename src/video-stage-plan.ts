export type FrameMemory = 'cpu' | 'amf' | 'd3d11' | 'vulkan' | 'cuda' | 'qsv';
export type VideoPixelFormat = 'p010le' | 'nv12' | 'yuv420p' | 'yuv422p10le' | 'y210le';

export interface FrameLayout {
  memory: FrameMemory;
  format: VideoPixelFormat;
  width: number;
  height: number;
}

export type VideoOperation =
  | {kind: 'decode'; codec: string; profile: string; output: FrameLayout}
  | {kind: 'transfer' | 'resize' | 'convert' | 'tone-map'; method: string; input: FrameLayout; output: FrameLayout}
  | {kind: 'encode'; input: FrameLayout; recipe: string};

type Verification = 'passed' | 'failed' | 'unverified';
export interface StageEvidence {
  operation: VideoOperation;
  functional: Verification;
  quality: Verification;
}

export interface VideoPlan {
  id: string;
  stages: readonly VideoOperation[];
  delivery: Verification;
}

const layoutKey = ({memory, format, width, height}: FrameLayout) => JSON.stringify([memory, format, width, height]);
function operationKey(stage: VideoOperation): string {
  switch (stage.kind) {
    case 'decode': return JSON.stringify([stage.kind, stage.codec, stage.profile, layoutKey(stage.output)]);
    case 'encode': return JSON.stringify([stage.kind, layoutKey(stage.input), stage.recipe]);
    default: return JSON.stringify([stage.kind, stage.method, layoutKey(stage.input), layoutKey(stage.output)]);
  }
}

/** Applies evidence to plans already ordered by the caller using comparable measurements.
 * A rejected or unmeasured resize never removes evidence for a separate decode.
 * Scope the evidence to the active FFmpeg, driver and device before evaluating plans.
 */
export function evaluateVideoPlans(plans: readonly VideoPlan[], evidence: readonly StageEvidence[], recipe: string) {
  const observed = new Map(evidence.map(item => [operationKey(item.operation), item]));
  return plans.map(plan => {
    const first = plan.stages[0], last = plan.stages.at(-1);
    if (first?.kind !== 'decode' || last?.kind !== 'encode' || last.recipe !== recipe) {
      return {id: plan.id, eligible: false, reasons: ['output-recipe-or-endpoints']};
    }
    const reasons = plan.stages.flatMap((stage, index) => {
      const previous = plan.stages[index - 1];
      if (index > 0 && (stage.kind === 'decode' || previous.kind === 'encode' ||
          layoutKey(previous.output) !== layoutKey(stage.input))) return [`stage-${index}:layout`];
      const finding = observed.get(operationKey(stage));
      if (finding?.functional !== 'passed') return [`stage-${index}:functional-${finding?.functional ?? 'unverified'}`];
      if (finding.quality !== 'passed') return [`stage-${index}:quality-${finding.quality}`];
      return [];
    });
    if (plan.delivery !== 'passed') reasons.push(`delivery-${plan.delivery}`);
    return {id: plan.id, eligible: reasons.length === 0, reasons};
  });
}
