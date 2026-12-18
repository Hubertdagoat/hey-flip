# Speaks the text file pointed at by FLIP_TTS_TEXT_PATH using the built-in
# Windows voice. Flip writes that file, then starts this script.
# FLIP_TTS_RATE is -10 (slow) to 10 (fast). FLIP_TTS_VOICE is optional.
# A bad voice name falls back to the Windows default voice.
# This voice always uses the Windows default output. It cannot follow
# Flip's headset picker, which applies to playback inside Flip.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$rate = 0
if ($env:FLIP_TTS_RATE -match '^-?\d+$') {
  $rate = [int]$env:FLIP_TTS_RATE
}
if ($rate -lt -10) { $rate = -10 }
if ($rate -gt 10) { $rate = 10 }
$synth.Rate = $rate

$voice = $env:FLIP_TTS_VOICE
if ($voice) {
  try { $synth.SelectVoice($voice) } catch { }
}

$path = $env:FLIP_TTS_TEXT_PATH
$text = [System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
$synth.Speak($text)
