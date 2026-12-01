# Tessdata

Models Tesseract loads from `--tessdata-dir`, vendored rather than fetched at
build time (D27). A build that depends on an archived repository staying online
is a build that fails one day.

## mrz.traineddata

The OCR-B model for passport and ID-card strips, from Doubango's
`tesseractMRZ` (BSD-3-Clause, archived January 2021), vendored December 2026:

    https://github.com/DoubangoTelecom/tesseractMRZ
    tessdata_best/mrz.traineddata  →  tessdata/mrz.traineddata
    sha256 e44f5b7a6bdd3f382ef3bfa84ee0057f5897946a84a094c26910e0a124f3a9bd

Its licence is kept beside it as `mrz.LICENSE`, which the BSD-3-Clause terms
require of a redistribution.

Without it, the machine-readable path reports that it cannot read and nothing
is filled in. It never falls back to the English model, which gets 45% of MRZ
characters wrong and would propose confident nonsense.

Do not use `Shreeshrii/tessdata_ocrb`, which is the first search result for
this: it has no licence file at all, and no licence means no grant of rights.

## Indonesian and English

Not here: `ind`, `eng` and `osd` come from Alpine's packages in the Dockerfile.
