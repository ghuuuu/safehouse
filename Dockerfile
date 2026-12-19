FROM node:24-alpine AS development-dependencies-env
COPY . /app
WORKDIR /app
RUN npm ci

FROM node:24-alpine AS production-dependencies-env
COPY ./package.json package-lock.json /app/
WORKDIR /app
RUN npm ci --omit=dev

FROM node:24-alpine AS build-env
COPY . /app/
COPY --from=development-dependencies-env /app/node_modules /app/node_modules
WORKDIR /app
RUN npm run build

FROM node:24-alpine
COPY ./package.json package-lock.json /app/
COPY --from=production-dependencies-env /app/node_modules /app/node_modules
COPY --from=build-env /app/build /app/build
# The server itself (D44): React Router's Express adapter, logging no query strings.
COPY server.mjs /app/
WORKDIR /app

# The reader (D27). Apache-2.0 engine and models, no GPU, no Python, no second
# process, and nothing resident: it is a program that starts, reads and exits.
# `osd` is the orientation detector — what notices a page is upside down;
# `ind` reads Indonesian papers (KTP, KK, SIM), which `eng` turns to noise.
RUN apk add --no-cache \
      tesseract-ocr \
      tesseract-ocr-data-eng \
      tesseract-ocr-data-ind \
      tesseract-ocr-data-osd

# The passport model, vendored rather than fetched: its source repository was
# archived in 2021, and a build that depends on an archived repository staying
# up is a build that fails one day (D27). Absent, the MRZ path says so and
# refuses rather than guessing with the English model.
COPY tessdata/ /usr/share/safehouse-tessdata/

# The page reader (D52): PaddleOCR's PP-OCRv6 small models, Apache-2.0, run in
# the server process on ONNX Runtime's WebAssembly build. Vendored for the same
# reason as the strip model. Tesseract above stays as the fallback, and for the
# searchable text layer laid over scanned PDFs.
COPY ocr-models/ /app/ocr-models/

# The document store's mount point. Compose mounts a host directory over it
# (D38), which keeps the host's ownership, so that directory must belong to
# uid 1000, the `node` user below; the server checks at boot and says so. A
# vault that writes its documents as root is one container escape away from
# being a worse problem than it needs to be, and the application writes
# nowhere else.
RUN mkdir -p /var/lib/safehouse/documents && chown -R node:node /var/lib/safehouse
USER node

EXPOSE 3000
CMD ["npm", "run", "start"]
