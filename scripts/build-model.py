#!/usr/bin/env python3
"""
Build the browser model files for AI karaoke.

1. Download UVR-MDX-NET-Inst_HQ_4.onnx (or reuse a cached copy) and verify
   its SHA-256.
2. Make a half-precision (fp16) copy for graphics chips that support it.
3. Split both versions into ~16 sequential pieces of similar compute cost.
   Running a piece at a time lets the browser give the graphics chip back
   to the screen between pieces, so phones don't freeze for seconds.
4. Check that the fp32 pieces chained together give exactly the same output
   as the original model.
5. Write manifest.json (piece files, sizes, SHA-256, input/output names).

Usage:  python3 scripts/build-model.py [--out public/models/mdx-inst-hq4]
Needs:  pip install onnx onnxconverter-common onnxruntime numpy
"""
import argparse
import hashlib
import json
import os
import sys
import urllib.request

import numpy as np
import onnx
from onnx import shape_inference
from onnx.utils import Extractor

SOURCE_URL = "https://huggingface.co/aaatmy/uvr-mdx-net-onnx/resolve/main/UVR-MDX-NET-Inst_HQ_4.onnx"
SOURCE_SHA256 = "3c4b5b9b05090fdf238f38ba5046813982d50e2a652e9cb3324ea79720c3c9c8"
INPUT, OUTPUT = "input", "output"
# Pieces are cut when their compute reaches about this many operations
# (the largest single operation in this model is ~40 G, a hard floor).
TARGET_GFLOP = 40.0


def sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def fetch_source(cache_dir: str) -> str:
    os.makedirs(cache_dir, exist_ok=True)
    path = os.path.join(cache_dir, "UVR-MDX-NET-Inst_HQ_4.onnx")
    if not os.path.exists(path) or sha256(path) != SOURCE_SHA256:
        print(f"downloading {SOURCE_URL}")
        urllib.request.urlretrieve(SOURCE_URL, path)
    if sha256(path) != SOURCE_SHA256:
        sys.exit("source model failed its SHA-256 check")
    return path


def node_costs(model: onnx.ModelProto) -> list[float]:
    """Approximate operation count of every node, for balancing the pieces."""
    m = onnx.ModelProto()
    m.CopyFrom(model)
    for d in m.graph.input[0].type.tensor_type.shape.dim:
        if d.dim_param:
            d.dim_value = 1
    m = shape_inference.infer_shapes(m)
    shapes = {}
    for v in list(m.graph.value_info) + list(m.graph.input) + list(m.graph.output):
        shapes[v.name] = [d.dim_value for d in v.type.tensor_type.shape.dim]
    init = {i.name: list(i.dims) for i in m.graph.initializer}
    shapes.update(init)
    costs = []
    for n in m.graph.node:
        out = shapes.get(n.output[0]) or []
        elems = int(np.prod(out)) if out else 0
        cost = float(elems)
        if n.op_type == "Conv" and n.input[1] in init:
            w = init[n.input[1]]
            cost = 2.0 * elems * int(np.prod(w[1:]))
        elif n.op_type == "ConvTranspose" and n.input[1] in init:
            w = init[n.input[1]]
            cost = 2.0 * int(np.prod(shapes[n.input[0]])) * int(np.prod(w[1:]))
        elif n.op_type == "MatMul" and n.input[0] in shapes:
            cost = 2.0 * elems * shapes[n.input[0]][-1]
        costs.append(cost)
    return costs


def plan_cuts(costs: list[float]) -> list[int]:
    """Node indices where a new piece starts (excluding 0)."""
    cuts, acc = [], 0.0
    for i, c in enumerate(costs):
        if acc > 0 and acc + c > TARGET_GFLOP * 1e9:
            cuts.append(i)
            acc = 0.0
        acc += c
    return cuts


def piece_io(model: onnx.ModelProto, start: int, end: int) -> tuple[list[str], list[str]]:
    """
    Inputs: tensors read by nodes [start, end) that are produced earlier.
    Outputs: tensors produced in [start, end) that later nodes (or the graph
    output) still need. Values are never passed through a piece: the runner
    keeps each value until its last use (ONNX Runtime crashes on a graph
    whose output is one of its own inputs).
    """
    nodes = model.graph.node
    inits = {i.name for i in model.graph.initializer}
    inside = nodes[start:end]
    produced_inside = {o for n in inside for o in n.output}
    inputs = sorted({x for n in inside for x in n.input if x and x not in inits and x not in produced_inside})
    needed_after = {x for n in nodes[end:] for x in n.input if x}
    needed_after.update(o.name for o in model.graph.output)
    outputs = sorted(o for o in produced_inside if o in needed_after)
    return inputs, outputs


def split(model: onnx.ModelProto, out_dir: str, prefix: str) -> list[dict]:
    costs = node_costs(model)
    bounds = [0] + plan_cuts(costs) + [len(model.graph.node)]
    # The extractor needs type/shape info for every tensor at a cut.
    extractor = Extractor(shape_inference.infer_shapes(model))
    pieces = []
    for k in range(len(bounds) - 1):
        start, end = bounds[k], bounds[k + 1]
        inputs, outputs = piece_io(model, start, end)
        piece = extractor.extract_model(inputs, outputs)
        # Keep the batch dimension symbolic so the browser can pin it to 1.
        file = f"{prefix}-{k:02d}.onnx"
        path = os.path.join(out_dir, file)
        onnx.save(piece, path)
        pieces.append({
            "file": file,
            "bytes": os.path.getsize(path),
            "sha256": sha256(path),
            "inputs": inputs,
            "outputs": outputs,
            "gflop": round(sum(costs[start:end]) / 1e9, 1),
        })
        print(f"  {file}: nodes {start}-{end - 1}, {pieces[-1]['gflop']} GFLOP, {pieces[-1]['bytes'] / 1e6:.1f} MB")
    return pieces


def write_flush_model(out_dir: str) -> None:
    """
    A one-number model (y = x + x). Running it with its output read back
    forces ONNX Runtime's WebGPU backend to submit all queued work and wait
    for it, which turns each model piece into a real pause point.
    """
    from onnx import TensorProto, helper
    x = helper.make_tensor_value_info("x", TensorProto.FLOAT, [1])
    y = helper.make_tensor_value_info("y", TensorProto.FLOAT, [1])
    graph = helper.make_graph([helper.make_node("Add", ["x", "x"], ["y"])], "flush", [x], [y])
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 13)])
    model.ir_version = 7
    onnx.checker.check_model(model)
    onnx.save(model, os.path.join(out_dir, "flush.onnx"))


def run_chain(pieces: list[dict], out_dir: str, x: np.ndarray) -> np.ndarray:
    """Run pieces in order the way the browser does, freeing values after their last use."""
    import onnxruntime as ort
    last_use = {}
    for i, p in enumerate(pieces):
        for n in p["inputs"]:
            last_use[n] = i
    values = {INPUT: x}
    for i, p in enumerate(pieces):
        sess = ort.InferenceSession(os.path.join(out_dir, p["file"]), providers=["CPUExecutionProvider"])
        res = sess.run(p["outputs"], {n: values[n] for n in p["inputs"]})
        values.update(zip(p["outputs"], res))
        for n in [k for k in values if last_use.get(k, -1) == i and k != OUTPUT]:
            del values[n]
    return values[OUTPUT]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="public/models/mdx-inst-hq4")
    ap.add_argument("--cache", default=".model-build")
    ap.add_argument("--skip-check", action="store_true")
    args = ap.parse_args()

    src = fetch_source(args.cache)
    os.makedirs(args.out, exist_ok=True)
    for f in os.listdir(args.out):
        if f.endswith(".onnx") or f == "manifest.json":  # includes flush.onnx
            os.remove(os.path.join(args.out, f))

    write_flush_model(args.out)
    fp32 = onnx.load(src)
    print("fp32 pieces")
    pieces32 = split(fp32, args.out, "fp32")

    from onnxconverter_common import float16
    fp16 = float16.convert_float_to_float16(fp32, keep_io_types=True)
    print("fp16 pieces")
    pieces16 = split(fp16, args.out, "fp16")

    if not args.skip_check:
        import onnxruntime as ort
        rng = np.random.default_rng(7)
        x = (rng.standard_normal((1, 4, 2560, 256)) * 3).astype(np.float32)
        full = ort.InferenceSession(src, providers=["CPUExecutionProvider"]).run([OUTPUT], {INPUT: x})[0]
        chained = run_chain(pieces32, args.out, x)
        diff = float(np.max(np.abs(full - chained)))
        print(f"fp32 split vs original: max abs difference {diff:.3e}")
        if diff > 1e-4:
            sys.exit("split model does not match the original")

    manifest = {
        "model": "UVR-MDX-NET-Inst_HQ_4",
        "sourceUrl": SOURCE_URL,
        "sourceSha256": SOURCE_SHA256,
        "input": INPUT,
        "output": OUTPUT,
        "flush": "flush.onnx",
        "variants": {
            "fp32": {"pieces": pieces32, "bytes": sum(p["bytes"] for p in pieces32)},
            "fp16": {"pieces": pieces16, "bytes": sum(p["bytes"] for p in pieces16)},
        },
    }
    with open(os.path.join(args.out, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=1)
    print(f"wrote {args.out}/manifest.json: fp32 {manifest['variants']['fp32']['bytes'] / 1e6:.1f} MB "
          f"in {len(pieces32)} pieces, fp16 {manifest['variants']['fp16']['bytes'] / 1e6:.1f} MB in {len(pieces16)} pieces")


if __name__ == "__main__":
    main()
