/** Fill the form from settings.json and send edits back. */

const form = document.getElementById("form");
const status = document.getElementById("status");

function fill(settings) {
  form.qaProvider.value = settings.qaProvider === "claude" || settings.qaProvider === "grok" ? settings.qaProvider : "none";
  form.claudeModel.value = settings.claudeModel === "claude-haiku-5-5" ? "claude-haiku-5-5" : "claude-sonnet-5-5";
  form.grokModel.value = settings.grok?.model || "grok-4.3";
  form.modelsFast.value = settings.models.fast;
  form.modelsHard.value = settings.models.hard;
  form.effort.value = settings.effort;
  form.characterMonitor.value = settings.characterMonitor;
  form.vadSilenceMs.value = settings.vadSilenceMs;
  form.maxLongEdge.value = settings.capture.maxLongEdge;
  form.sttEngine.value = settings.stt.engine;
  form.sttModel.value = settings.stt.model;
  form.sttDevice.value = settings.stt.device;
  form.whisperCppExe.value = settings.stt.whisperCppExe;
  form.whisperCppModel.value = settings.stt.whisperCppModel;
  form.qwenModel.value = settings.qwenModel === "1.7B" ? "1.7B" : "0.6B";
  form.qwenSpeaker.value = settings.qwenSpeaker === "Ryan" || settings.qwenSpeaker === "Serena" ? settings.qwenSpeaker : "Aiden";
  form.ttsEngine.value = settings.tts.engine;
  const known = [...form.ttsVoice.options].some((option) => option.value === settings.tts.voice);
  if (settings.tts.voice && !known) {
    const extra = document.createElement("option");
    extra.value = settings.tts.voice;
    extra.textContent = settings.tts.voice;
    form.ttsVoice.append(extra);
  }
  form.ttsVoice.value = settings.tts.voice || "af_heart";
  form.ttsSpeed.value = settings.tts.speed;
  form.ttsRate.value = settings.tts.rate;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  status.textContent = "Saving…";
  const result = await window.flipSettings.save({
    qaProvider: form.qaProvider.value,
    claudeModel: form.claudeModel.value,
    grokModel: form.grokModel.value,
    modelsFast: form.modelsFast.value,
    modelsHard: form.modelsHard.value,
    model: form.modelsHard.value,
    effort: form.effort.value,
    characterMonitor: Number(form.characterMonitor.value),
    vadSilenceMs: Number(form.vadSilenceMs.value),
    maxLongEdge: Number(form.maxLongEdge.value),
    sttEngine: form.sttEngine.value,
    sttModel: form.sttModel.value,
    sttDevice: form.sttDevice.value,
    whisperCppExe: form.whisperCppExe.value,
    whisperCppModel: form.whisperCppModel.value,
    qwenModel: form.qwenModel.value,
    qwenSpeaker: form.qwenSpeaker.value,
    ttsEngine: form.ttsEngine.value,
    ttsVoice: form.ttsVoice.value,
    ttsSpeed: Number(form.ttsSpeed.value),
    ttsRate: Number(form.ttsRate.value),
  });
  if (!result.ok) {
    status.textContent = result.errors.join(" ");
    return;
  }
  status.textContent = "Saved. The next question uses these settings. Restart Flip if you changed the speech engine.";
});

window.flipSettings.load().then(fill).catch((error) => {
  status.textContent = error.message || "Could not load settings.";
});
