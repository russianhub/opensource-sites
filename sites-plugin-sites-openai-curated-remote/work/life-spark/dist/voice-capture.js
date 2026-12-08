'use strict';

(() => {
  let sdkPromise;

  function loadSdk() {
    if (window.SpeechSDK) return Promise.resolve(window.SpeechSDK);
    sdkPromise ||= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/microsoft-cognitiveservices-speech-sdk@1.46.0/distrib/browser/microsoft.cognitiveservices.speech.sdk.bundle-min.js';
      script.crossOrigin = 'anonymous';
      script.integrity = 'sha384-Efxooo4sAJF/fdWzx+2k1D5EvJjcl0ZiG3K8ncsQBj2f/2Z328UZkjk4xRnsVgAQ';
      script.onload = () => window.SpeechSDK ? resolve(window.SpeechSDK) : reject(new Error('SDK unavailable'));
      script.onerror = reject;
      document.head.append(script);
    }).catch(error => {
      sdkPromise = null;
      throw error;
    });
    return sdkPromise;
  }

  window.createQuietVoiceCapture = getCredentials => {
    const controller = new AbortController();
    let nextResult = 0;
    let stream;
    let input;
    let recognizer;
    let renewal;
    let startup;
    const capture = { start, stop, abort: close };

    function close() {
      if (controller.signal.aborted) return false;
      controller.abort();
      clearTimeout(startup);
      clearInterval(renewal);
      stream?.getTracks().forEach(track => track.stop());
      try { recognizer?.close(); } finally { input?.close(); }
      return true;
    }

    function fail(error) {
      if (close()) capture.onerror?.({ error });
    }

    function end() {
      if (close()) capture.onend?.();
    }

    function emit(text, isFinal) {
      if (controller.signal.aborted) return;
      const resultIndex = nextResult;
      if (isFinal) nextResult += 1;
      const result = Object.assign([{ transcript: text }], { isFinal });
      capture.onresult?.({ resultIndex, results: { length: resultIndex + 1, [resultIndex]: result } });
    }

    async function start() {
      startup = setTimeout(() => fail('network'), 12000);
      try {
        const microphone = navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        }).then(media => {
          if (controller.signal.aborted) media.getTracks().forEach(track => track.stop());
          else stream = media;
          return media;
        });
        const [sdk, credentials, media] = await Promise.all([
          loadSdk(), getCredentials(controller.signal), microphone,
        ]);
        if (controller.signal.aborted) return;
        const config = sdk.SpeechConfig.fromAuthorizationToken(credentials.token, credentials.region);
        config.speechRecognitionLanguage = 'ru-RU';
        config.setProperty(sdk.PropertyId.Speech_SegmentationSilenceTimeoutMs, '400');
        input = sdk.AudioConfig.fromStreamInput(media);
        recognizer = new sdk.SpeechRecognizer(config, input);
        media.getAudioTracks().forEach(track => track.addEventListener('ended', () => fail('audio-capture')));
        recognizer.speechStartDetected = () => capture.onspeechstart?.({ timeStamp: performance.now() });
        recognizer.recognizing = (_, event) => emit(event.result.text, false);
        recognizer.recognized = (_, event) => {
          if (event.result.reason === sdk.ResultReason.RecognizedSpeech) emit(event.result.text, true);
          else if (event.result.reason === sdk.ResultReason.NoMatch) {
            capture.onresult?.({ resultIndex: nextResult, results: { length: nextResult } });
          }
        };
        recognizer.canceled = (_, event) => {
          if (event.reason === sdk.CancellationReason.Error) fail('network');
        };
        recognizer.sessionStopped = end;
        recognizer.startContinuousRecognitionAsync(() => {
          if (controller.signal.aborted) return;
          clearTimeout(startup);
          capture.onstart?.();
          renewal = setInterval(async () => {
            try {
              const credentials = await getCredentials(controller.signal);
              if (!controller.signal.aborted) recognizer.authorizationToken = credentials.token;
            } catch {
              fail('network');
            }
          }, 8 * 60 * 1000);
        }, () => fail('network'));
      } catch (error) {
        const reason = error.name === 'NotAllowedError' ? 'not-allowed'
          : ['NotFoundError', 'NotReadableError'].includes(error.name) ? 'audio-capture' : 'network';
        fail(reason);
      }
    }

    function stop() {
      if (!recognizer) end();
      else recognizer.stopContinuousRecognitionAsync(end, () => fail('network'));
    }

    return capture;
  };
})();
