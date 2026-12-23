<script lang="ts">
  import { onMount } from 'svelte';
  import EditorShell from './components/editor/EditorShell.svelte';
  import LanguageSelect from './components/LanguageSelect.svelte';
  import LanguageToggleButton from './components/LanguageToggleButton.svelte';
  import { applyDocumentLanguage, readStoredLanguage, writeStoredLanguage, type Language } from './lib/i18n';
  import { decodeSnapshot, encodeSnapshot, getRuntimeState, parseRoute, SNAPSHOT_KEY, type Route, type SnapshotRead } from './lib/reference';

  function isReferencePath(pathname: string): boolean {
    return pathname === '/reference' || pathname.startsWith('/reference/');
  }

  function stripReferencePrefix(pathname: string): string {
    if (pathname === '/reference' || pathname === '/reference/') return '/';
    return pathname.startsWith('/reference/') ? pathname.slice('/reference'.length) : pathname;
  }

  let language = $state<Language | null>(readStoredLanguage());
  let mode = $state<'editor' | 'reference'>(isReferencePath(location.pathname) ? 'reference' : 'editor');
  let route = $state<Route>(parseRoute(stripReferencePrefix(location.pathname)));
  let draft = $state('');
  let stored = $state<SnapshotRead>({ status: 'empty' });
  let message = $state('');
  let failure = $state('');
  let platform = $state('web');
  let runtime = $state(getRuntimeState(!document.hidden, navigator.onLine));

  function updateRuntime() {
    runtime = getRuntimeState(!document.hidden, navigator.onLine);
  }

  function chooseLanguage(next: Language) {
    language = next;
    writeStoredLanguage(next);
    applyDocumentLanguage(next);
  }

  function toggleLanguage() {
    chooseLanguage((language ?? 'ko') === 'ko' ? 'en' : 'ko');
  }

  function refresh() {
    try {
      stored = decodeSnapshot(localStorage.getItem(SNAPSHOT_KEY));
      if (stored.status === 'valid') draft = stored.value.note;
      failure = '';
    } catch (error) {
      failure = error instanceof Error ? error.message : '저장소에 접근할 수 없습니다.';
      if (mode === 'reference') navigate('/error');
    }
  }

  function navigate(path: string) {
    const clean = path.startsWith('/') ? path : `/${path}`;
    const fullPath = clean === '/' ? '/reference' : `/reference${clean}`;
    history.pushState({}, '', fullPath);
    mode = 'reference';
    route = parseRoute(clean);
    message = '';
  }

  function openReference() {
    history.pushState({}, '', '/reference');
    mode = 'reference';
    route = 'home';
    message = '';
    refresh();
  }

  function openEditor() {
    history.pushState({}, '', '/');
    mode = 'editor';
    message = '';
  }

  function onPopState() {
    const nextRef = isReferencePath(location.pathname);
    mode = nextRef ? 'reference' : 'editor';
    if (nextRef) {
      const stripped = stripReferencePrefix(location.pathname);
      route = stripped === '/error' ? 'error' : parseRoute(stripped);
      refresh();
    }
    message = '';
  }

  function save() {
    if (stored.status === 'corrupt') return;
    try {
      const value = { note: draft, savedAt: new Date().toISOString() };
      localStorage.setItem(SNAPSHOT_KEY, encodeSnapshot(value));
      stored = { status: 'valid', value };
      message = '기기에 저장했습니다.';
      failure = '';
    } catch (error) {
      failure = error instanceof Error ? error.message : '저장하지 못했습니다.';
      navigate('/error');
    }
  }

  function restore() {
    if (stored.status === 'corrupt') return;
    refresh();
    if (!failure) message = stored.status === 'valid' ? '저장된 내용을 복원했습니다.' : '복원할 저장 내용이 없습니다.';
  }

  function discardCorrupt() {
    try {
      localStorage.removeItem(SNAPSHOT_KEY);
      stored = { status: 'empty' };
      message = '손상된 데이터를 지웠습니다.';
    } catch (error) {
      failure = error instanceof Error ? error.message : '데이터를 지우지 못했습니다.';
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
    applyDocumentLanguage(language ?? 'ko');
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
  <LanguageSelect onSelect={chooseLanguage} />
{:else if mode === 'editor'}
  <div class="montacut-app-root">
    <EditorShell {language} onLanguageChange={chooseLanguage} onOpenReference={openReference} />
  </div>
{:else}
<main class="shell">
  <header class="topbar">
    <a class="wordmark" href="/reference" onclick={(event) => { event.preventDefault(); navigate('/'); }}>FR<span>·</span></a>
    <div class="topbar-right">
      <button class="quiet" onclick={openEditor}>← 에디터로</button>
      <span class="life-status">{runtime.activity === 'active' ? '실행 중' : '일시 정지'}</span>
      <span class="platform">{platform}</span>
      <LanguageToggleButton {language} onToggle={toggleLanguage} testId="language-toggle-btn-reference" />
      <button class="quiet" onclick={() => navigate(route === 'settings' ? '/' : '/settings')}>{route === 'settings' ? '저장 화면' : '환경 정보'}</button>
    </div>
  </header>

  {#if runtime.connectivity === 'offline'}
    <aside class="offline" role="status">인터넷 연결이 없습니다. 이 예제의 로컬 저장과 복원은 계속 사용할 수 있습니다.</aside>
  {/if}

  {#if route === 'error'}
    <section class="content error-view" aria-labelledby="error-title">
      <p class="eyebrow">LOCAL ERROR</p>
      <h1 id="error-title">저장소를 사용할 수 없습니다.</h1>
      <p class="muted">기기 저장 영역이 거부했거나 공간이 부족할 수 있습니다. 다시 시도해 주세요.</p>
      <pre>{failure}</pre>
      <div class="actions"><button class="primary" onclick={() => { refresh(); if (!failure) navigate('/'); }}>다시 시도</button><button class="secondary" onclick={() => navigate('/')}>돌아가기</button></div>
    </section>
  {:else if route === 'settings'}
    <section class="content" aria-labelledby="settings-title">
      <p class="eyebrow">REFERENCE / 01</p>
      <h1 id="settings-title">실행 환경</h1>
      <p class="lede">같은 화면과 데이터 코드를 웹, 앱인토스, 네이티브 컨테이너에서 재사용합니다.</p>
      <div class="info-grid">
        <article><span>화면 프레임워크</span><strong>Svelte 5 · TypeScript</strong></article>
        <article><span>개발 서버 / 빌드</span><strong>Vite</strong></article>
        <article><span>저장 위치</span><strong>이 기기의 브라우저 저장소</strong></article>
        <article><span>연결된 서비스</span><strong>없음</strong></article>
      </div>
      <button class="back-link" onclick={() => navigate('/')}>← 저장 화면으로</button>
    </section>
  {:else}
    <section class="content" aria-labelledby="home-title">
      <p class="eyebrow">INDEPENDENT FACTORY / M2</p>
      <h1 id="home-title">저장하고,<br /><span>다시 이어가세요.</span></h1>
      <p class="lede">네 플랫폼에서 공통으로 쓸 수 있는 로컬 저장과 화면 이동을 확인합니다.</p>

      <section class="editor" aria-label="로컬 저장 예제">
        <div class="editor-heading"><div><span class="eyebrow">LOCAL SNAPSHOT</span><h2>메모</h2></div><span class:good={stored.status === 'valid'} class:bad={stored.status === 'corrupt'} class="save-status">{stored.status === 'valid' ? '저장됨' : stored.status === 'corrupt' ? '확인 필요' : '아직 저장 안 됨'}</span></div>
        <label for="note">이 기기에 남길 내용</label>
        <textarea id="note" bind:value={draft} rows="4" placeholder="다음에 이어서 볼 내용을 적어 두세요." disabled={stored.status === 'corrupt'}></textarea>
        <div class="actions"><button class="primary" onclick={save} disabled={stored.status === 'corrupt'}>저장하기</button><button class="secondary" onclick={restore}>복원하기</button></div>
        {#if stored.status === 'valid'}<p class="timestamp">마지막 저장 · {new Date(stored.value.savedAt).toLocaleString('ko-KR')}</p>{/if}
        {#if stored.status === 'corrupt'}<div class="warning" role="alert"><strong>저장 파일을 읽을 수 없습니다.</strong><p>원본을 보존하고 있어요. 파일을 내려받거나, 확인한 뒤 직접 지울 수 있습니다.</p><div class="actions"><button class="secondary" onclick={downloadCorrupt}>손상 데이터 내려받기</button><button class="danger" onclick={discardCorrupt}>손상 데이터 지우기</button></div></div>{/if}
        {#if message}<p class="notice" role="status">{message}</p>{/if}
      </section>

      <div class="route-card"><div><span class="eyebrow">NAVIGATION</span><strong>주소를 바꾸고 뒤로 가기를 지원합니다.</strong></div><button class="arrow" aria-label="환경 정보 열기" onclick={() => navigate('/settings')}>↗</button></div>
      <div class="footnote"><span class="dot"></span>데이터는 이 기기에만 저장됩니다.</div>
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
