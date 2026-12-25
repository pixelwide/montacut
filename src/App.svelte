<script lang="ts">
  import { onMount } from 'svelte';
  import EditorShell from './components/editor/EditorShell.svelte';
  import LanguageSelect from './components/LanguageSelect.svelte';
  import LanguageToggleButton from './components/LanguageToggleButton.svelte';
  import {
    LANGUAGE_LOCALES,
    applyDocumentLanguage,
    detectDeviceLanguage,
    nextLanguage,
    readStoredLanguage,
    writeStoredLanguage,
    type Language,
  } from './lib/i18n';
  import { decodeSnapshot, encodeSnapshot, getRuntimeState, parseRoute, SNAPSHOT_KEY, type Route, type SnapshotRead } from './lib/reference';

  function isReferencePath(pathname: string): boolean {
    return pathname === '/reference' || pathname.startsWith('/reference/');
  }

  function stripReferencePrefix(pathname: string): string {
    if (pathname === '/reference' || pathname === '/reference/') return '/';
    return pathname.startsWith('/reference/') ? pathname.slice('/reference'.length) : pathname;
  }

  let detectedLanguage = $state<Language>(detectDeviceLanguage());
  let language = $state<Language | null>(readStoredLanguage());
  let mode = $state<'editor' | 'reference'>(isReferencePath(location.pathname) ? 'reference' : 'editor');
  let route = $state<Route>(parseRoute(stripReferencePrefix(location.pathname)));
  let draft = $state('');
  let stored = $state<SnapshotRead>({ status: 'empty' });
  let messageKey = $state('');
  let failure = $state('');
  let platform = $state('web');
  let runtime = $state(getRuntimeState(!document.hidden, navigator.onLine));

  function tr(ko: string, en: string, ja: string): string {
    const current = language ?? detectedLanguage;
    return current === 'ja' ? ja : current === 'en' ? en : ko;
  }

  function messageText(key: string): string {
    if (key === 'saved') return tr('기기에 저장했습니다.', 'Saved on this device.', 'この端末に保存しました。');
    if (key === 'restored') return tr('저장된 내용을 복원했습니다.', 'Restored the saved content.', '保存内容を復元しました。');
    if (key === 'noRestore') return tr('복원할 저장 내용이 없습니다.', 'There is nothing to restore.', '復元する保存内容がありません。');
    if (key === 'discarded') return tr('손상된 데이터를 지웠습니다.', 'Removed the corrupt data.', '破損データを削除しました。');
    return '';
  }

  function updateRuntime() {
    runtime = getRuntimeState(!document.hidden, navigator.onLine);
  }

  function chooseLanguage(next: Language) {
    language = next;
    writeStoredLanguage(next);
    applyDocumentLanguage(next);
  }

  function toggleLanguage() {
    chooseLanguage(nextLanguage(language ?? detectedLanguage));
  }

  function refresh() {
    try {
      stored = decodeSnapshot(localStorage.getItem(SNAPSHOT_KEY));
      if (stored.status === 'valid') draft = stored.value.note;
      failure = '';
    } catch (error) {
      failure = error instanceof Error ? error.message : tr('저장소에 접근할 수 없습니다.', 'Storage is unavailable.', 'ストレージにアクセスできません。');
      if (mode === 'reference') navigate('/error');
    }
  }

  function navigate(path: string) {
    const clean = path.startsWith('/') ? path : `/${path}`;
    const fullPath = clean === '/' ? '/reference' : `/reference${clean}`;
    history.pushState({}, '', fullPath);
    mode = 'reference';
    route = parseRoute(clean);
    messageKey = '';
  }

  function openReference() {
    history.pushState({}, '', '/reference');
    mode = 'reference';
    route = 'home';
    messageKey = '';
    refresh();
  }

  function openEditor() {
    history.pushState({}, '', '/');
    mode = 'editor';
    messageKey = '';
  }

  function onPopState() {
    const nextRef = isReferencePath(location.pathname);
    mode = nextRef ? 'reference' : 'editor';
    if (nextRef) {
      const stripped = stripReferencePrefix(location.pathname);
      route = stripped === '/error' ? 'error' : parseRoute(stripped);
      refresh();
    }
    messageKey = '';
  }

  function save() {
    if (stored.status === 'corrupt') return;
    try {
      const value = { note: draft, savedAt: new Date().toISOString() };
      localStorage.setItem(SNAPSHOT_KEY, encodeSnapshot(value));
      stored = { status: 'valid', value };
      messageKey = 'saved';
      failure = '';
    } catch (error) {
      failure = error instanceof Error ? error.message : tr('저장하지 못했습니다.', 'Could not save.', '保存できませんでした。');
      navigate('/error');
    }
  }

  function restore() {
    if (stored.status === 'corrupt') return;
    refresh();
    if (!failure) messageKey = stored.status === 'valid' ? 'restored' : 'noRestore';
  }

  function discardCorrupt() {
    try {
      localStorage.removeItem(SNAPSHOT_KEY);
      stored = { status: 'empty' };
      messageKey = 'discarded';
    } catch (error) {
      failure = error instanceof Error ? error.message : tr('데이터를 지우지 못했습니다.', 'Could not remove the data.', 'データを削除できませんでした。');
      navigate('/error');
    }
  }

  function downloadCorrupt() {
    if (stored.status !== 'corrupt') return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([stored.raw], { type: 'application/json' }));
    link.download = 'montacut-corrupt-save.json';
    link.click();
    URL.revokeObjectURL(link.href);
  }

  onMount(() => {
    updateRuntime();
    applyDocumentLanguage(language ?? detectedLanguage);
    if (mode === 'reference') {
      refresh();
    }
    platform = document.documentElement.dataset.platform ?? 'web';
    addEventListener('popstate', onPopState);
    document.addEventListener('visibilitychange', updateRuntime);
    addEventListener('online', updateRuntime);
    addEventListener('offline', updateRuntime);
    return () => {
      removeEventListener('popstate', onPopState);
      document.removeEventListener('visibilitychange', updateRuntime);
      removeEventListener('online', updateRuntime);
      removeEventListener('offline', updateRuntime);
    };
  });
</script>

<svelte:head>
  <title>{mode === 'editor' ? 'Montacut Studio' : 'Montacut'}</title>
  <meta name="description" content="Montacut Desktop Manual Editor & U01 Reference" />
</svelte:head>

{#if language === null}
  <LanguageSelect {detectedLanguage} onSelect={chooseLanguage} />
{:else if mode === 'editor'}
  <div class="montacut-app-root">
    <EditorShell {language} onLanguageChange={chooseLanguage} onOpenReference={openReference} />
  </div>
{:else}
<main class="shell">
  <header class="topbar">
    <a class="wordmark" href="/reference" onclick={(event) => { event.preventDefault(); navigate('/'); }}>FR<span>·</span></a>
    <div class="topbar-right">
      <button class="quiet" onclick={openEditor}>{tr('← 에디터로', '← Back to editor', '← エディターへ')}</button>
      <span class="life-status">{runtime.activity === 'active' ? tr('실행 중', 'Running', '実行中') : tr('일시 정지', 'Paused', '一時停止')}</span>
      <span class="platform">{platform}</span>
      <LanguageToggleButton {language} onToggle={toggleLanguage} testId="language-toggle-btn-reference" />
      <button class="quiet" onclick={() => navigate(route === 'settings' ? '/' : '/settings')}>{route === 'settings' ? tr('저장 화면', 'Snapshot', '保存画面') : tr('환경 정보', 'Runtime', '環境情報')}</button>
    </div>
  </header>

  {#if runtime.connectivity === 'offline'}
    <aside class="offline" role="status">{tr('인터넷 연결이 없습니다. 이 예제의 로컬 저장과 복원은 계속 사용할 수 있습니다.', 'No internet connection. Local save and restore keep working in this example.', 'インターネット接続がありません。この例のローカル保存と復元は引き続き利用できます。')}</aside>
  {/if}

  {#if route === 'error'}
    <section class="content error-view" aria-labelledby="error-title">
      <p class="eyebrow">LOCAL ERROR</p>
      <h1 id="error-title">{tr('저장소를 사용할 수 없습니다.', 'Storage is unavailable.', 'ストレージを利用できません。')}</h1>
      <p class="muted">{tr('기기 저장 영역이 거부했거나 공간이 부족할 수 있습니다. 다시 시도해 주세요.', 'Device storage was denied or may be full. Please try again.', '端末の保存領域が拒否されたか、容量が不足している可能性があります。再試行してください。')}</p>
      <pre>{failure}</pre>
      <div class="actions"><button class="primary" onclick={() => { refresh(); if (!failure) navigate('/'); }}>{tr('다시 시도', 'Try again', '再試行')}</button><button class="secondary" onclick={() => navigate('/')}>{tr('돌아가기', 'Back', '戻る')}</button></div>
    </section>
  {:else if route === 'settings'}
    <section class="content" aria-labelledby="settings-title">
      <p class="eyebrow">REFERENCE / 01</p>
      <h1 id="settings-title">{tr('실행 환경', 'Runtime', '実行環境')}</h1>
      <p class="lede">{tr('같은 화면과 데이터 코드를 웹, 앱인토스, 네이티브 컨테이너에서 재사용합니다.', 'The same screen and data code is reused on web, Apps in Toss, and native containers.', '同じ画面とデータコードを Web・Apps in Toss・ネイティブコンテナで再利用します。')}</p>
      <div class="info-grid">
        <article><span>{tr('화면 프레임워크', 'UI framework', '画面フレームワーク')}</span><strong>Svelte 5 · TypeScript</strong></article>
        <article><span>{tr('개발 서버 / 빌드', 'Dev server / build', '開発サーバー / ビルド')}</span><strong>Vite</strong></article>
        <article><span>{tr('저장 위치', 'Storage location', '保存場所')}</span><strong>{tr('이 기기의 브라우저 저장소', "This device's browser storage", 'この端末のブラウザストレージ')}</strong></article>
        <article><span>{tr('연결된 서비스', 'Connected services', '接続サービス')}</span><strong>{tr('없음', 'None', 'なし')}</strong></article>
      </div>
      <button class="back-link" onclick={() => navigate('/')}>{tr('← 저장 화면으로', '← Back to snapshot', '← 保存画面へ')}</button>
    </section>
  {:else}
    <section class="content" aria-labelledby="home-title">
      <p class="eyebrow">INDEPENDENT FACTORY / M2</p>
      <h1 id="home-title">{tr('저장하고,', 'Save and', '保存して、')}<br /><span>{tr('다시 이어가세요.', 'pick it up again.', 'また続けよう。')}</span></h1>
      <p class="lede">{tr('네 플랫폼에서 공통으로 쓸 수 있는 로컬 저장과 화면 이동을 확인합니다.', 'Check local storage and navigation shared across all four platforms.', '4つのプラットフォームで共通に使えるローカル保存と画面移動を確認します。')}</p>

      <section class="editor" aria-label={tr('로컬 저장 예제', 'Local snapshot example', 'ローカル保存の例')}>
        <div class="editor-heading"><div><span class="eyebrow">LOCAL SNAPSHOT</span><h2>{tr('메모', 'Note', 'メモ')}</h2></div><span class:good={stored.status === 'valid'} class:bad={stored.status === 'corrupt'} class="save-status">{stored.status === 'valid' ? tr('저장됨', 'Saved', '保存済み') : stored.status === 'corrupt' ? tr('확인 필요', 'Check needed', '確認必要') : tr('아직 저장 안 됨', 'Not saved yet', '未保存')}</span></div>
        <label for="note">{tr('이 기기에 남길 내용', 'What to keep on this device', 'この端末に残す内容')}</label>
        <textarea id="note" bind:value={draft} rows="4" placeholder={tr('다음에 이어서 볼 내용을 적어 두세요.', 'Write a note to continue from next time.', '次に続ける内容を書いておいてください。')} disabled={stored.status === 'corrupt'}></textarea>
        <div class="actions"><button class="primary" onclick={save} disabled={stored.status === 'corrupt'}>{tr('저장하기', 'Save', '保存する')}</button><button class="secondary" onclick={restore}>{tr('복원하기', 'Restore', '復元する')}</button></div>
        {#if stored.status === 'valid'}<p class="timestamp">{tr('마지막 저장', 'Last saved', '最終保存')} · {new Date(stored.value.savedAt).toLocaleString(LANGUAGE_LOCALES[language])}</p>{/if}
        {#if stored.status === 'corrupt'}<div class="warning" role="alert"><strong>{tr('저장 파일을 읽을 수 없습니다.', 'The saved file cannot be read.', '保存ファイルを読み込めません。')}</strong><p>{tr('원본을 보존하고 있어요. 파일을 내려받거나, 확인한 뒤 직접 지울 수 있습니다.', 'The original is preserved. Download it, or remove it after checking.', '元データを保持しています。ダウンロードするか、確認後に削除できます。')}</p><div class="actions"><button class="secondary" onclick={downloadCorrupt}>{tr('손상 데이터 내려받기', 'Download corrupt data', '破損データをダウンロード')}</button><button class="danger" onclick={discardCorrupt}>{tr('손상 데이터 지우기', 'Remove corrupt data', '破損データを削除')}</button></div></div>{/if}
        {#if messageKey}<p class="notice" role="status">{messageText(messageKey)}</p>{/if}
      </section>

      <div class="route-card"><div><span class="eyebrow">NAVIGATION</span><strong>{tr('주소를 바꾸고 뒤로 가기를 지원합니다.', 'Supports URL changes and back navigation.', 'URL 変更と戻る操作に対応します。')}</strong></div><button class="arrow" aria-label={tr('환경 정보 열기', 'Open runtime info', '環境情報を開く')} onclick={() => navigate('/settings')}>↗</button></div>
      <div class="footnote"><span class="dot"></span>{tr('데이터는 이 기기에만 저장됩니다.', 'Data is stored only on this device.', 'データはこの端末にのみ保存されます。')}</div>
    </section>
  {/if}
</main>
{/if}

<style>
  .montacut-app-root {
    position: fixed;
    inset: 0;
    background: #0b0f17;
    color: #e2e8f0;
    overflow: hidden;
  }
</style>
