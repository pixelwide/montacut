<script lang="ts">
  import type { Language } from '../../lib/i18n';
  interface Props {
    language?: Language;
    workflow: any;
    counts: any;
    busy: boolean;
    boardOpen: boolean;
    weddingOpen: boolean;
    titlePlateOpen?: boolean;
    devTools?: boolean;
    safeZone15On?: boolean;
    onToggleSafeZone15?: () => void;
    onStage: (stage: string) => void;
    onToggleBoard: () => void;
    onSeed?: () => void;
    onToggleWedding: () => void;
    onToggleTitlePlate?: () => void;
  }

  let { language = 'ko', workflow, counts, busy, boardOpen, weddingOpen, titlePlateOpen = false, devTools = false, safeZone15On = false, onToggleSafeZone15, onStage, onToggleBoard, onSeed, onToggleWedding, onToggleTitlePlate }: Props = $props();
  const tr = (ko: string, en: string, ja: string) => (language === 'ja' ? ja : language === 'en' ? en : ko);

  const stages = $derived([
    { id: 'brief', label: 'Brief', sub: tr('구성', 'Plan', '構成') },
    { id: 'slate', label: 'Slate', sub: tr('생성·검수', 'Generate · Review', '生成・検収') },
    { id: 'edit', label: 'Edit', sub: tr('마감', 'Finish', '仕上げ') },
    { id: 'deliver', label: 'Deliver', sub: tr('출력', 'Export', '書き出し') },
  ]);
</script>

<nav
  class="workflow-ribbon"
  aria-label={tr('몬타컷 워크플로우 단계', 'Montacut workflow stages', 'モンタカット ワークフロー段階')}
  data-testid="workflow-ribbon"
  data-stage={workflow.stage}
>
  <div class="wf-stages" role="tablist" aria-label={tr('워크플로우 4단계', '4-step workflow', 'ワークフロー4段階')}>
    {#each stages as stage, i (stage.id)}
      <button
        type="button"
        role="tab"
        class="wf-stage"
        class:active={workflow.stage === stage.id}
        aria-selected={workflow.stage === stage.id}
        data-testid={`workflow-stage-${stage.id}`}
        disabled={busy}
        onclick={() => onStage(stage.id)}
      >
        <span class="wf-step-no">{i + 1}</span>
        <span class="wf-step-label">{stage.label}</span>
        <span class="wf-step-sub">{stage.sub}</span>
      </button>
      {#if i < stages.length - 1}
        <span class="wf-arrow" aria-hidden="true">→</span>
      {/if}
    {/each}
  </div>

  <div class="wf-summary" data-testid="workflow-summary">
    <span class="wf-chip">{tr('컷', 'Cuts', 'カット')} {counts.total}</span>
    <span class="wf-chip ok">{tr('통과', 'Approved', '合格')} {counts.approved}</span>
    <span class="wf-chip warn">{tr('검수', 'Review', '検収')} {counts.pendingReview}</span>
    <span class="wf-chip hatch">{tr('해치', 'Hatch', 'ハッチ')} {counts.hatch}</span>
    <span class="wf-chip queue">{tr('큐', 'Queue', 'キュー')} {counts.queued}</span>
  </div>

  <div class="wf-actions">
    <button
      type="button"
      class="wf-btn"
      class:primary={boardOpen}
      data-testid="workflow-board-toggle"
      onclick={onToggleBoard}
    >
      <span class="wf-btn-full">{boardOpen ? tr('보드 닫기', 'Close board', 'ボードを閉じる') : tr('컷 보드 · 슬롯 도크', 'Cut board · slot dock', 'カットボード · スロットドック')}</span><span class="wf-btn-short">{boardOpen ? tr('닫기', 'Close', '閉じる') : tr('보드', 'Board', 'ボード')}</span>
    </button>
    {#if devTools}
    <button
      type="button"
      class="wf-btn"
      data-testid="workflow-seed-btn"
      disabled={busy}
      title={tr('합성 6컷으로 6개 상태를 채웁니다', 'Fill 6 states with 6 synthetic cuts', '合成6カットで6状態を埋めます')}
      onclick={() => onSeed?.()}
    >
      {tr('합성 컷', 'Synthetic cuts', '合成カット')}
    </button>
    {/if}
    <button
      type="button"
      class="wf-btn"
      class:primary={safeZone15On}
      aria-pressed={safeZone15On}
      data-testid="workflow-safezone15-toggle"
      onclick={() => onToggleSafeZone15?.()}
    ><span class="wf-btn-full">{tr('세이프존 15%', 'Safe zone 15%', 'セーフゾーン 15%')}</span><span class="wf-btn-short">{tr('세이프 15%', 'Safe 15%', 'セーフ 15%')}</span></button>
    <button
      type="button"
      class="wf-btn"
      class:primary={titlePlateOpen}
      data-testid="titleplate-panel-toggle"
      title={tr('웨딩 타이틀 · 클래식 템플릿 편집', 'Wedding Title · Classic template editor', 'ウェディングタイトル · クラシック テンプレート編集')}
      onclick={onToggleTitlePlate}
    >
      <span class="wf-btn-full">{tr('타이틀 템플릿', 'Title template', 'タイトルテンプレート')}</span><span class="wf-btn-short">{tr('타이틀', 'Title', 'タイトル')}</span>
    </button>
    <button
      type="button"
      class="wf-btn"
      class:primary={weddingOpen}
      data-testid="wedding-board-toggle"
      title={tr('웨딩 M1 무드 룩북 · 141초 26슬롯 타임라인', 'Wedding M1 mood lookbook · 141s 26-slot timeline', 'ウェディング M1 ムードルックブック · 141秒 26スロットタイムライン')}
      onclick={onToggleWedding}
    >
      <span class="wf-btn-full">{tr('웨딩 M1', 'Wedding M1', 'ウェディング M1')}</span><span class="wf-btn-short">{tr('웨딩 M1', 'Wedding', 'ウェディング')}</span>
    </button>
  </div>
</nav>

<style>
  .workflow-ribbon {
    flex: 0 0 40px;
    height: 40px;
    min-height: 40px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 10px;
    background: #101722;
    border-bottom: 1px solid #2b384e;
    color: #e2e8f0;
    font-size: 11px;
    overflow: hidden;
  }
  .wf-stages {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 0 0 auto;
  }
  .wf-stage {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 28px;
    padding: 0 8px;
    border-radius: 6px;
    border: 1px solid #2e3b52;
    background: #151d2b;
    color: #9aa8bb;
    font-size: 11px;
    cursor: pointer;
    white-space: nowrap;
  }
  .wf-stage:hover:not(:disabled) {
    background: #1c2839;
    color: #e2e8f0;
  }
  .wf-stage.active {
    background: rgba(242, 163, 60, 0.16);
    border-color: rgba(242, 163, 60, 0.7);
    color: #ffd08a;
    font-weight: 700;
  }
  .wf-stage:disabled {
    opacity: 0.5;
    cursor: wait;
  }
  .wf-step-no {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    border-radius: 999px;
    background: #253247;
    color: #cbd5e1;
    font-size: 9px;
    font-weight: 700;
  }
  .wf-stage.active .wf-step-no {
    background: #f2a33c;
    color: #101722;
  }
  .wf-step-sub {
    color: #7f8ea3;
    font-size: 10px;
  }
  .wf-stage.active .wf-step-sub {
    color: #f2c68b;
  }
  .wf-arrow {
    color: #4b5a70;
    font-size: 10px;
  }
  .wf-summary {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 0 0 auto;
  }
  .wf-chip {
    padding: 2px 6px;
    border-radius: 999px;
    background: #172030;
    border: 1px solid #2e3b52;
    color: #9aa8bb;
    white-space: nowrap;
  }
  .wf-chip.ok { color: #7ddba6; border-color: rgba(87, 201, 138, 0.45); }
  .wf-chip.warn { color: #ffd08a; border-color: rgba(242, 163, 60, 0.45); }
  .wf-chip.hatch { color: #c4b5fd; border-color: rgba(167, 139, 250, 0.45); }
  .wf-chip.queue { color: var(--mc-accent); border-color: rgba(96, 165, 250, 0.45); }
  .wf-actions {
    display: flex;
    align-items: center;
    gap: 5px;
    flex: 0 1 auto;
    min-width: 0;
    margin-left: auto;
  }
  .wf-btn-short { display: none; }
  .wf-btn {
    height: 26px;
    padding: 0 9px;
    border-radius: 6px;
    border: 1px solid #3d4c64;
    background: #1b2433;
    color: #dbe5f1;
    font-size: 11px;
    cursor: pointer;
    white-space: nowrap;
  }
  .wf-btn:hover:not(:disabled) { background: #263349; }
  .wf-btn.primary {
    border-color: #f2a33c;
    color: #ffd08a;
    background: rgba(242, 163, 60, 0.14);
  }
  .wf-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  @media (max-width: 1240px) {
    .wf-step-sub { display: none; }
    .workflow-ribbon { gap: 6px; padding: 0 6px; }
    .wf-stage { padding: 0 6px; gap: 4px; }
    .wf-summary { gap: 3px; }
    .wf-btn-full { display: none; }
    .wf-btn-short { display: inline; }
    .wf-chip { padding: 2px 5px; flex: 0 0 auto; }
    .wf-actions { gap: 4px; margin-left: auto; }
    .wf-btn { padding: 0 6px; }
  }
</style>
