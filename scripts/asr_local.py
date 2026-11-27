"""Offline speech recognition for the DSH GPT-SoVITS plugin.

Uses the ASR models that already ship inside the GPT-SoVITS runtime
(``tools/asr/models``) through FunASR, so no download is needed.  Writes the
``wav|speaker|LANG|text`` list that the GPT-SoVITS dataset preparation steps
consume.

Run it with the GPT-SoVITS runtime python and the GPT-SoVITS root as the
working directory::

    runtime/python.exe -s <plugin>/scripts/asr_local.py -i <wavdir> -o <outdir> -l zh

Only standard library plus FunASR; every failure is printed and skipped so one
bad clip cannot abort a dataset.
"""

import argparse
import os
import sys
import traceback


def model_paths(root, language):
    models = os.path.join(root, "tools", "asr", "models")
    if language == "yue":
        return {
            "model": os.path.join(
                models,
                "speech_UniASR_asr_2pass-cantonese-CHS-16k-common-vocab1468-tensorflow1-online",
            ),
            "vad_model": None,
            "punc_model": None,
        }
    return {
        "model": os.path.join(
            models,
            "speech_paraformer-large_asr_nat-zh-cn-16k-common-vocab8404-pytorch",
        ),
        "vad_model": os.path.join(models, "speech_fsmn_vad_zh-cn-16k-common-pytorch"),
        "punc_model": os.path.join(
            models, "punc_ct-transformer_zh-cn-common-vocab272727-pytorch"
        ),
    }


def build_model(paths, device):
    """Build the FunASR pipeline, dropping optional stages that cannot load.

    The bundled runtime is Python 3.12 without ``distutils``, so some FunASR
    sub-modules (the punctuation model among them) fail to register.  The
    recognizer itself still works, so each optional stage is retried without.
    """
    from funasr import AutoModel

    kwargs = {"disable_update": True}
    if device:
        kwargs["device"] = device
    attempts = [
        {"vad_model": paths["vad_model"], "punc_model": paths["punc_model"]},
        {"vad_model": paths["vad_model"]},
        {},
    ]
    last = None
    for extra in attempts:
        try:
            return AutoModel(model=paths["model"], **extra, **kwargs)
        except Exception as error:  # noqa: BLE001 - report the last failure
            last = error
            dropped = ", ".join(sorted(extra)) or "all optional stages"
            print("ASR stage unavailable (%s): %s" % (dropped, error), flush=True)
    raise last


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("-i", "--input_folder", required=True)
    parser.add_argument("-o", "--output_folder", required=True)
    parser.add_argument("-l", "--language", default="zh")
    parser.add_argument("-d", "--device", default="")
    args = parser.parse_args()

    root = os.path.abspath(os.getcwd())
    paths = model_paths(root, args.language)
    missing = [p for p in paths.values() if p and not os.path.isdir(p)]
    if missing:
        print("ASR models are missing: " + ", ".join(missing), file=sys.stderr, flush=True)
        return 2

    try:
        model = build_model(paths, args.device)
    except Exception:
        traceback.print_exc()
        return 3

    target = os.path.abspath(args.input_folder)
    # `-i` accepts either a folder (dataset pass) or one clip (reference audio
    # transcription from the panel); the list format is identical.
    if os.path.isfile(target):
        folder = os.path.dirname(target)
        names = [os.path.basename(target)]
        speaker = os.path.splitext(names[0])[0]
    else:
        folder = target
        names = sorted(os.listdir(folder))
        speaker = os.path.basename(folder)
    output = []
    total = 0
    for name in names:
        path = os.path.join(folder, name)
        if not os.path.isfile(path):
            continue
        if not name.lower().endswith((".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac")):
            continue
        total += 1
        try:
            text = model.generate(input=path)[0]["text"]
        except Exception:
            traceback.print_exc()
            continue
        text = (text or "").strip()
        if text == "":
            continue
        output.append("%s|%s|%s|%s" % (path, speaker, args.language.upper(), text))
        print("[%d/%d] %s -> %s" % (len(output), total, name, text), flush=True)

    out_dir = args.output_folder or os.path.join(root, "output", "asr_opt")
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.abspath(os.path.join(out_dir, "%s.list" % speaker))
    with open(out_path, "w", encoding="utf-8") as handle:
        handle.write("\n".join(output))
    print("ASR finished: %d/%d clips -> %s" % (len(output), total, out_path), flush=True)
    return 0 if output else 4


if __name__ == "__main__":
    sys.exit(main())
