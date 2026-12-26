<script lang="ts">
  // PT01: 상단 풀폭 패널은 폐기됐다. 좌측 텍스트 탭 라이브러리로 통합된
  // TitlePlateLibrary의 얇은 호환 래퍼만 유지한다.
  import TitlePlateLibrary from './TitlePlateLibrary.svelte';
  interface Props {
    language?: any;
    onActivate?: () => void;
  }
  let { language = 'ko', onActivate }: Props = $props();
</script>

<TitlePlateLibrary {language} {onActivate} />
