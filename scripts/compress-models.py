"""Rebuilds the two model files the phone downloads. Only needed to change a model, never to build the site.

Usage: python scripts/compress-models.py boxes SOURCE.onnx OUT.onnx
       python scripts/compress-models.py fingerprint SOURCE.safetensors OUT.onnx

Sources, both Apache 2.0:
  boxes        onnx-community/dfine_s_obj365-ONNX at a61e4cdfe4f9d3188a305d91e37dbf38688ffbb8, onnx/model.onnx
  fingerprint  timm/vit_pe_core_small_patch16_384.fb at 255fa76e26fdf8daa47e0d607da46b7051879045, model.safetensors
Made with Python 3.11, torch 2.6.0, timm, safetensors, onnx, onnxruntime and onnx-ir.

Large tables become 8-bit. The other weights are stored in half precision, with a step that expands them
on loading, so the phone still calculates in full precision. Both shortcuts we tried first failed quietly:
4-bit loses accuracy, and calculating in half precision gives wrong boxes on the graphics chip.
"""
import os
import sys
import tempfile

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper
from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer


def export_fingerprint(source, out):
    import timm
    import torch
    from safetensors.torch import load_file

    model = timm.create_model("vit_pe_core_small_patch16_384.fb", pretrained=False)
    model.load_state_dict(load_file(source))
    model.eval()
    for part in model.modules():
        if hasattr(part, "fused_attn"):
            part.fused_attn = False
    axes = {"pixel_values": {0: "batch"}, "embeds": {0: "batch"}}
    torch.onnx.export(model, torch.zeros(2, 3, 384, 384), out, input_names=["pixel_values"], output_names=["embeds"],
                      dynamic_axes=axes, opset_version=17, dynamo=False)


def store_in_half(model):
    graph, kept, expand = model.graph, [], []
    for weights in graph.initializer:
        if weights.data_type == TensorProto.FLOAT and np.prod(weights.dims, dtype=int) >= 256:
            values = numpy_helper.to_array(weights)
            if np.isfinite(values).all() and np.abs(values).max() < 60000:
                half = numpy_helper.from_array(values.astype(np.float16), weights.name + "_half")
                kept.append(half)
                expand.append(helper.make_node("Cast", [half.name], [weights.name], name="expand_" + weights.name, to=TensorProto.FLOAT))
                continue
        kept.append(weights)
    nodes = list(graph.node)
    del graph.initializer[:], graph.node[:]
    graph.initializer.extend(kept)
    graph.node.extend(expand + nodes)
    onnx.checker.check_model(model)


def main(kind, source, out):
    with tempfile.TemporaryDirectory() as folder:
        if kind == "fingerprint":
            exported = os.path.join(folder, "model.onnx")
            export_fingerprint(source, exported)
            source = exported
        small = MatMulNBitsQuantizer(onnx.load(source), bits=8, block_size=32, is_symmetric=True)
        small.process()
    store_in_half(small.model.model)
    onnx.save(small.model.model, out)
    print(out, round(os.path.getsize(out) / 1e6, 1), "MB")


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] not in ("boxes", "fingerprint"):
        sys.exit(__doc__)
    main(*sys.argv[1:])
