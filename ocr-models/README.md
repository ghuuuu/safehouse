# OCR models

The page reader's models (D52), vendored rather than fetched at build time for
the same reason as `tessdata/` (D27): a build that depends on somebody else's
download server staying up is a build that fails one day.

PaddleOCR's PP-OCRv6 "small" text detector and recogniser, as converted to
ONNX by RapidOCR. Both are Apache-2.0, PaddleOCR's licence and RapidOCR's; the
licence text is kept beside them as `LICENSE`, which redistribution requires.
Vendored December 2026 from RapidOCR v3.10.0:

    https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6/det/PP-OCRv6_det_small.onnx
    sha256 090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f

    https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv6/rec/PP-OCRv6_rec_small.onnx
    sha256 6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884

`PP-OCRv6_rec_small.keys.txt` is the recogniser's alphabet, one character per
line, copied out of the model's own `character` metadata (ONNX Runtime's
WebAssembly build cannot read model metadata). Its order is the model's output
order; never sort or edit it.

    sha256 f7aa897ca828a4c7c9e2739c30f9161a33306d532f020bcdb91dcfb664a5507e

Without these files the reader falls back to Tesseract, as before D52.
