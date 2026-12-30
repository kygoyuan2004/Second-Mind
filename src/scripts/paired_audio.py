"""Decode device recordings locally before starting a speech model."""

import io
import wave

import av


def paired_audio(filename, max_seconds):
    """Return a bounded mono WAV, including for uploads with no duration header."""
    rate = 16000
    allowed = {"wav", "mp3", "ogg", "matroska", "webm", "mov", "mp4", "m4a", "3gp", "3g2", "mj2", "aac"}
    options = {"protocol_whitelist": "pipe", "format_whitelist": ",".join(sorted(allowed))}
    result = io.BytesIO()
    with open(filename, "rb") as source, av.open(source, options=options) as container:
        if not container.streams.audio or not allowed.intersection(container.format.name.split(",")):
            raise ValueError("录音没有可读取的音轨。")
        resampler = av.AudioResampler(format="s16", layout="mono", rate=rate)
        samples = 0

        def frames():
            for frame in container.decode(audio=0):
                yield from resampler.resample(frame)
            yield from resampler.resample(None)

        with wave.open(result, "wb") as output:
            output.setparams((1, 2, rate, 0, "NONE", "not compressed"))
            for frame in frames():
                samples += frame.samples
                if samples > max_seconds * rate:
                    raise SystemExit(38)
                output.writeframesraw(frame.to_ndarray().astype("<i2", copy=False).tobytes())
        if not samples:
            raise ValueError("录音中没有可识别的内容。")
    result.seek(0)
    return result
