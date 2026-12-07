'use strict';

window.createVoiceRecognizer = function ({ credentials, stream, onSpeech, onPartial, onFinal, onError, onEnd }) {
  const sdk = window.SpeechSDK;
  if (!sdk || credentials.provider !== 'azure') throw new Error('语音识别组件不可用，请刷新后重试。');
  const config = sdk.SpeechConfig.fromAuthorizationToken(credentials.token, credentials.region);
  config.speechRecognitionLanguage = 'ru-RU';
  config.setProperty(sdk.PropertyId.Speech_SegmentationSilenceTimeoutMs, '400');
  const input = sdk.AudioConfig.fromStreamInput(stream);
  let recognizer;
  try {
    recognizer = new sdk.SpeechRecognizer(config, input);
  } catch (error) {
    input.close();
    throw error;
  }

  recognizer.speechStartDetected = onSpeech;
  recognizer.recognizing = (_, event) => onPartial(event.result);
  recognizer.recognized = (_, event) => {
    if (event.result.reason === sdk.ResultReason.RecognizedSpeech) onFinal(event.result);
    if (event.result.reason === sdk.ResultReason.NoMatch) onFinal();
  };
  recognizer.canceled = (_, event) => {
    if (event.reason === sdk.CancellationReason.Error) onError();
  };
  recognizer.sessionStopped = onEnd;

  return {
    start: () => new Promise((resolve, reject) => recognizer.startContinuousRecognitionAsync(resolve, reject)),
    stop: () => new Promise((resolve, reject) => recognizer.stopContinuousRecognitionAsync(resolve, reject)),
    renew: token => { recognizer.authorizationToken = token; },
    close: () => {
      recognizer.close();
      input.close();
    },
  };
};
