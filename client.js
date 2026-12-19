window.__ModuleLoader__.load({
  id: '@local/dsh-nagato-read-aloud',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useRef, useState } = React;

    const NS = 'nagato-read-aloud';
    const ROUTE = '/__nagato-read-aloud/synthesize';
    const STYLE_ID = 'dsh-nagato-read-aloud-style';

    const FALLBACK = {
      idle: '朗读这条回复',
      loading: '正在合成语音，点击取消',
      playing: '停止朗读',
      retry: '重试朗读',
      empty: '这条回复没有可朗读的文字',
      errorNetwork: '无法连接语音服务',
      errorBusy: '语音服务繁忙，请稍后重试',
      errorTooLong: '这条回复太长，暂时无法朗读',
      errorTimeout: '语音合成超时，请稍后重试',
      errorPlayback: '音频播放失败，请重试',
      errorUnavailable: '朗读暂时不可用，请稍后重试',
      errorFailed: '朗读失败，请稍后重试',
    };

    const CSS = [
      '.dshr-action{display:inline-flex;align-items:center;justify-content:center;flex:none;',
      'width:calc(28px + var(--dsh-content-font-delta,0px));height:calc(28px + var(--dsh-content-font-delta,0px));',
      'padding:6px;border:none;border-radius:var(--dsw-radius-sm,6px);background:transparent;',
      'color:var(--dsw-alias-label-tertiary,#8c8c94);cursor:pointer;box-sizing:border-box;vertical-align:middle;}',
      '.dshr-action:not(:disabled):hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.16));',
      'color:var(--dsw-alias-label-secondary,#66666e);}',
      '.dshr-action:not(:disabled):active{color:var(--dsw-alias-label-primary,#222);}',
      '.dshr-action:focus-visible{outline:2px solid var(--dsw-alias-link,#4f8cff);outline-offset:1px;}',
      '.dshr-action:disabled{opacity:.4;cursor:default;}',
      '.dshr-action[data-nagato-read="playing"]{color:var(--dsw-alias-state-business-primary,#4f8cff);}',
      '.dshr-action[data-error="true"]{color:var(--dsw-alias-state-error-primary,#e5484d);}',
      '.dshr-action svg{display:block;width:16px;height:16px;pointer-events:none;}',
      '.dshr-bars{display:inline-flex;align-items:center;justify-content:center;gap:2px;width:16px;height:16px;}',
      '.dshr-bars i{display:block;width:2px;border-radius:1px;background:currentColor;height:14px;transform-origin:center;}',
      '.dshr-action[data-nagato-read="playing"] .dshr-bars i{animation:dshr-voice-bars .9s ease-in-out infinite;}',
      '.dshr-action[data-nagato-read="playing"] .dshr-bars i:nth-child(1){animation-delay:-.65s;}',
      '.dshr-action[data-nagato-read="playing"] .dshr-bars i:nth-child(2){animation-delay:-.2s;}',
      '.dshr-action[data-nagato-read="playing"] .dshr-bars i:nth-child(3){animation-delay:-.45s;}',
      '.dshr-action[data-nagato-read="playing"] .dshr-bars i:nth-child(4){animation-delay:-.05s;}',
      '.dshr-action[data-nagato-read="loading"] .dshr-bars i{height:4px;animation:dshr-voice-wait .75s ease-in-out infinite alternate;}',
      '.dshr-action[data-nagato-read="loading"] .dshr-bars i:nth-child(2){animation-delay:.15s;}',
      '.dshr-action[data-nagato-read="loading"] .dshr-bars i:nth-child(3){animation-delay:.3s;}',
      '.dshr-action[data-nagato-read="loading"] .dshr-bars i:nth-child(4){animation-delay:.45s;}',
      '.dshr-error{color:var(--dsw-alias-state-error-primary,#e5484d);font-size:12px;line-height:28px;',
      'max-width:40vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
      '@keyframes dshr-voice-bars{0%,100%{transform:scaleY(.35);}50%{transform:scaleY(1);}}',
      '@keyframes dshr-voice-wait{from{transform:scaleY(.55);opacity:.45;}to{transform:scaleY(1.15);opacity:1;}}',
      '@media (prefers-reduced-motion:reduce){.dshr-action .dshr-bars i{animation:none!important;}',
      '.dshr-action[data-nagato-read="playing"] .dshr-bars i:nth-child(1){transform:scaleY(.4);}',
      '.dshr-action[data-nagato-read="playing"] .dshr-bars i:nth-child(2){transform:scaleY(1);}',
      '.dshr-action[data-nagato-read="playing"] .dshr-bars i:nth-child(3){transform:scaleY(.65);}',
      '.dshr-action[data-nagato-read="playing"] .dshr-bars i:nth-child(4){transform:scaleY(.85);}}',
    ].join('');

    const LOCALE = {
      zh: {
        idle: FALLBACK.idle,
        loading: FALLBACK.loading,
        playing: FALLBACK.playing,
        retry: FALLBACK.retry,
        empty: FALLBACK.empty,
        errorNetwork: FALLBACK.errorNetwork,
        errorBusy: FALLBACK.errorBusy,
        errorTooLong: FALLBACK.errorTooLong,
        errorTimeout: FALLBACK.errorTimeout,
        errorPlayback: FALLBACK.errorPlayback,
        errorUnavailable: FALLBACK.errorUnavailable,
        errorFailed: FALLBACK.errorFailed,
      },
      en: {
        idle: 'Read this reply aloud',
        loading: 'Synthesizing speech — click to cancel',
        playing: 'Stop reading',
        retry: 'Retry reading',
        empty: 'This reply has no text to read',
        errorNetwork: 'Cannot reach the speech service',
        errorBusy: 'The speech service is busy. Try again shortly',
        errorTooLong: 'This reply is too long to read aloud',
        errorTimeout: 'Speech synthesis timed out. Try again shortly',
        errorPlayback: 'Audio playback failed. Try again',
        errorUnavailable: 'Read aloud is temporarily unavailable',
        errorFailed: 'Read aloud failed. Try again shortly',
      },
    };

    function tr(t, key) {
      try {
        const value = typeof t === 'function' ? t(key) : '';
        if (typeof value === 'string' && value && value !== key) return value;
      } catch {
        // Fall through to the bundled text.
      }
      return FALLBACK[key] || key;
    }

    function errorForCode(t, code) {
      if (code === 'RATE_LIMITED') return tr(t, 'errorBusy');
      if (code === 'TEXT_TOO_LONG') return tr(t, 'errorTooLong');
      if (code === 'GATEWAY_TIMEOUT') return tr(t, 'errorTimeout');
      if (code === 'UPSTREAM_UNAVAILABLE' || code === 'INVALID_REQUEST') return tr(t, 'errorUnavailable');
      return tr(t, 'errorFailed');
    }

    function installStyle() {
      if (typeof document === 'undefined') return () => {};
      const previous = document.getElementById(STYLE_ID);
      if (previous) previous.remove();
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
      return () => {
        if (style.isConnected) style.remove();
      };
    }

    let stopActive = null;

    function SpeakIcon() {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: 16,
        height: 16,
        'aria-hidden': true,
        focusable: false,
      },
      h('path', {
        d: 'M3.6 9.3h3.3L11.2 5.6a.6.6 0 0 1 1 .46v11.88a.6.6 0 0 1-1 .46l-4.3-3.7H3.6a.6.6 0 0 1-.6-.6V9.9a.6.6 0 0 1 .6-.6z',
        fill: 'currentColor',
      }),
      h('path', {
        d: 'M14.7 8.5a4.9 4.9 0 0 1 0 7M17.6 5.9a8.7 8.7 0 0 1 0 12.2',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
      }));
    }

    function VoiceBars() {
      return h('span', { className: 'dshr-bars', 'aria-hidden': true },
        h('i'), h('i'), h('i'), h('i'));
    }

    function NagatoReadAloudAction(props) {
      const { messageId, useChat, t } = props;
      const text = useChat((snapshot) => {
        for (const node of snapshot.nodes.values()) {
          if (node.kind !== 'assistant-step' || node.data?.finalNode?.messageId !== messageId) continue;
          const blocks = node.data.blocks ?? node.data.finalNode?.blocks ?? [];
          return blocks
            .filter((block) => block.kind === 'text' && typeof block.text === 'string')
            .map((block) => block.text)
            .join('\n\n');
        }
        return '';
      });
      const [phase, setPhase] = useState('idle');
      const [error, setError] = useState(null);
      const mountedRef = useRef(true);
      const stopRef = useRef(null);

      useEffect(() => {
        mountedRef.current = true;
        return () => {
          mountedRef.current = false;
          const stop = stopRef.current;
          if (stop) stop();
        };
      }, []);

      const hasText = typeof text === 'string' && text.trim().length > 0;

      const begin = () => {
        if (stopRef.current) {
          stopRef.current();
          return;
        }
        if (!hasText) return;
        if (stopActive) {
          const previous = stopActive;
          stopActive = null;
          try { previous(); } catch { /* Ignore stale audio state. */ }
        }

        setError(null);
        setPhase('loading');
        const controller = new AbortController();
        const state = { audio: null, objectUrl: null, alive: true };

        const stop = () => {
          if (!state.alive) return;
          state.alive = false;
          controller.abort();
          if (state.audio) {
            state.audio.onended = null;
            state.audio.onerror = null;
            state.audio.pause();
            state.audio.removeAttribute('src');
            state.audio.load();
            state.audio = null;
          }
          if (state.objectUrl) {
            URL.revokeObjectURL(state.objectUrl);
            state.objectUrl = null;
          }
          if (stopActive === stop) stopActive = null;
          if (stopRef.current === stop) stopRef.current = null;
          if (mountedRef.current) setPhase('idle');
        };

        const finishWithError = (message) => {
          if (!state.alive) return;
          stop();
          if (mountedRef.current) setError(message);
        };

        stopRef.current = stop;
        stopActive = stop;

        (async () => {
          try {
            const response = await fetch(ROUTE, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text }),
              signal: controller.signal,
            });
            if (!response.ok) {
              let code = '';
              try {
                code = (await response.json())?.code ?? '';
              } catch { /* Use the generic message below. */ }
              if (state.alive) finishWithError(errorForCode(t, code));
              return;
            }
            const blob = await response.blob();
            if (!state.alive) return;
            if (!blob.size) {
              finishWithError(tr(t, 'errorUnavailable'));
              return;
            }
            state.objectUrl = URL.createObjectURL(blob);
            const audio = new Audio(state.objectUrl);
            state.audio = audio;
            audio.preload = 'auto';
            audio.onended = () => stop();
            audio.onerror = () => finishWithError(tr(t, 'errorPlayback'));
            setPhase('playing');
            try {
              await audio.play();
            } catch {
              if (state.alive) finishWithError(tr(t, 'errorPlayback'));
            }
          } catch (reason) {
            if (!state.alive) return;
            if (reason?.name === 'AbortError') {
              stop();
              return;
            }
            finishWithError(reason instanceof TypeError ? tr(t, 'errorNetwork') : tr(t, 'errorFailed'));
          }
        })();
      };

      const busy = phase === 'loading' || phase === 'playing';
      let label;
      if (phase === 'loading') label = tr(t, 'loading');
      else if (phase === 'playing') label = tr(t, 'playing');
      else if (!hasText) label = tr(t, 'empty');
      else if (error) label = `${tr(t, 'retry')} — ${error}`;
      else label = tr(t, 'idle');

      return h(React.Fragment, null,
        h('button', {
          type: 'button',
          className: 'dshr-action',
          'data-nagato-read': phase,
          'data-error': error ? 'true' : undefined,
          'data-action-ongoing': busy || error ? '' : undefined,
          'aria-label': label,
          'aria-pressed': phase === 'playing',
          'aria-busy': phase === 'loading',
          title: label,
          disabled: !hasText && phase === 'idle',
          onClick: begin,
        }, busy ? h(VoiceBars) : h(SpeakIcon)),
        error ? h('span', { className: 'dshr-error', role: 'alert', title: error }, error) : null);
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => installStyle());
        ctx.effect(() => ctx.locale.register(NS, LOCALE));
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions',
          id: 'nagato-read-aloud',
          order: 30,
          locale: NS,
        }, NagatoReadAloudAction));
      },
    };
  },
});
