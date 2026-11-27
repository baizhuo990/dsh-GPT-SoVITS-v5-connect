"""Write the GPT (s1) trainer config without touching the upstream file.

`webui.py` loads `GPT_SoVITS/configs/s1longer*.yaml`, applies a handful of
overrides in memory and hands a temporary YAML to `s1_train.py`.  The panel does
the same, but the patch has to happen where a YAML parser is available, so this
script takes the base file, a JSON patch and an output path.

Usage:
    python patch_s1.py <base.yaml> <out.yaml> '<json overrides>'
"""

import json
import sys

import yaml


def deep_merge(target, patch):
    for key, value in patch.items():
        if isinstance(value, dict) and isinstance(target.get(key), dict):
            deep_merge(target[key], value)
        else:
            target[key] = value
    return target


def main():
    if len(sys.argv) < 4:
        print("usage: patch_s1.py <base.yaml> <out.yaml> <json>", file=sys.stderr)
        return 2
    base, out, raw = sys.argv[1], sys.argv[2], sys.argv[3]
    overrides = json.loads(raw)
    with open(base, encoding="utf-8") as handle:
        data = yaml.load(handle, Loader=yaml.FullLoader)
    deep_merge(data, overrides)
    with open(out, "w", encoding="utf-8") as handle:
        # `s1_train.py` re-opens this file with the system code page (cp936 here),
        # so keep the bytes ASCII and let YAML's \uXXXX escapes carry Chinese paths.
        yaml.dump(
            data,
            handle,
            default_flow_style=False,
            allow_unicode=False,
            sort_keys=False,
        )
    print("patched %s -> %s" % (base, out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
