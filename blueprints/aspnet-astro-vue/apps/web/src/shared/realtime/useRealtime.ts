/** @file Vue 元件使用即時推送的 composable（即時推送能力）：啟動共用連線、註冊事件與「重新連上後補查」，元件卸載時自動取消註冊。 */
import { getCurrentInstance, onBeforeUnmount, onMounted, ref, type Ref } from 'vue';
import { onRealtimeEvent, onRealtimeReconnected, onRealtimeState, realtimeState, startRealtime, type RealtimeState } from './realtimeClient';

/** useRealtime 提供給元件的操作。 */
export interface RealtimeComposable {
  /** 目前的連線狀態，可直接顯示在畫面上。 */ state: Ref<RealtimeState>;
  /**
   * 收到事件時執行。
   * @param input 事件名稱與處理函式。
   */
  on(input: { name: string; handler: (payload: unknown) => void }): void;
  /**
   * 斷線後重新連上時執行（補查錯過的資料）。
   * @param handler 處理函式。
   */
  onReconnected(handler: () => void): void;
}

/**
 * 在元件中使用即時推送；需要登入，沒有登入時不建立連線。
 * @returns 連線狀態與註冊事件的函式。
 */
export function useRealtime(): RealtimeComposable {
  const state = ref<RealtimeState>(realtimeState());
  const cleanups: Array<() => void> = [onRealtimeState(next => (state.value = next))];
  // 只在瀏覽器連線：Astro 建置時也會執行元件的 setup
  if (getCurrentInstance() !== null) {
    onMounted(() => void startRealtime());
    onBeforeUnmount(() => cleanups.forEach(cleanup => cleanup()));
  } else if (typeof window !== 'undefined') {
    void startRealtime();
  }
  return {
    state,
    on: ({ name, handler }) => cleanups.push(onRealtimeEvent({ name, handler })),
    onReconnected: handler => cleanups.push(onRealtimeReconnected(handler)),
  };
}
