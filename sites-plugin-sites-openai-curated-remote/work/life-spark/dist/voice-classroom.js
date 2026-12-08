'use strict';

(() => {
  let modelPromise;

  function loadModel() {
    modelPromise ||= new Promise((resolve, reject) => {
      if (window.Vosk) {
        resolve(window.Vosk);
        return;
      }
      const script = document.createElement('script');
      script.src = 'voice-assets/vosk-0.0.8.js';
      script.onload = () => window.Vosk ? resolve(window.Vosk) : reject(new Error('Vosk unavailable'));
      script.onerror = reject;
      document.head.append(script);
    }).then(vosk => vosk.createModel(new URL('voice-assets/vosk-ru-0.22.tar.gz', location.href).href))
      .catch(error => {
        modelPromise = null;
        throw error;
      });
    return modelPromise;
  }

  window.createClassroomCapture = () => {
    let closed = false;
    let context, stream, source, node, recognizer, muted;
    let resultIndex = 0;
    const capture = { start, abort: close, stop: () => { if (close()) capture.onend?.(); } };

    function close() {
      if (closed) return false;
      closed = true;
      if (node) node.onaudioprocess = null;
      source?.disconnect();
      node?.disconnect();
      muted?.disconnect();
      stream?.getTracks().forEach(track => track.stop());
      recognizer?.remove();
      context?.close().catch(() => {});
      return true;
    }

    function fail(error) {
      if (close()) capture.onerror?.({ error });
    }

    function emit(text, isFinal) {
      if (closed) return;
      if (!text && !isFinal) return;
      const index = resultIndex;
      if (isFinal) resultIndex += 1;
      const result = Object.assign([{ transcript: text }], { isFinal });
      capture.onresult?.({ resultIndex: index, results: { length: index + 1, [index]: result } });
    }

    async function start() {
      try {
        context = new window.AudioContext();
        const ready = context.resume();
        const mic = navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true, autoGainControl: true },
          video: false,
        }).then(media => {
          if (closed) media.getTracks().forEach(track => track.stop());
          else stream = media;
        });
        capture.onloading?.();
        const [model] = await Promise.all([loadModel(), ready, mic]);
        if (closed) return;
        recognizer = new model.KaldiRecognizer(context.sampleRate);
        recognizer.on('partialresult', message => emit(message.result.partial, false));
        recognizer.on('result', message => emit(message.result.text, true));
        recognizer.on('error', () => fail('local-model'));
        stream.getAudioTracks().forEach(track => track.addEventListener('ended', () => fail('audio-capture')));
        source = context.createMediaStreamSource(stream);
        node = context.createScriptProcessor(4096, 1, 1);
        // Keep processing active without routing audible microphone audio to the speaker.
        muted = context.createGain();
        muted.gain.value = 0;
        source.connect(node);
        node.connect(muted);
        muted.connect(context.destination);
        node.onaudioprocess = event => {
          try { recognizer.acceptWaveform(event.inputBuffer); }
          catch { fail('local-model'); }
        };
        capture.onstart?.();
      } catch (error) {
        fail(error.name === 'NotAllowedError' ? 'not-allowed'
          : ['NotFoundError', 'NotReadableError'].includes(error.name) ? 'audio-capture' : 'local-model');
      }
    }

    return capture;
  };
})();
