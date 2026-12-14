# Nordvik's language model for the LLM lab: llama.cpp's server (build b13258) with Qwen2.5-1.5B-Instruct Q4_K_M, CPU
# only. Both are pinned (rulings S-4, P-F15): the image by its multi-arch index digest, the weights by SHA256SUMS. Every
# AI lesson's prompt was gated 5/5 on exactly these, so a change of either re-runs the gate (Dependabot ignores the
# image). The flags and the user come from docker-compose.yml.

# The weights, fetched and checked in this discarded stage (the same pinned image: it has curl and sha256sum), from the
# primary URL or the byte-identical mirror that SHA256SUMS names. Only the checked file reaches the final image.
FROM ghcr.io/ggml-org/llama.cpp:server-b13258@sha256:9547102e04ebb17443c8251ee0dd7fddfe4ecfe5a770d8a8dfba6ad12abc84b0 AS weights
WORKDIR /weights
COPY targets/llm/SHA256SUMS /weights/SHA256SUMS
RUN set -eu; \
    file=qwen2.5-1.5b-instruct-q4_k_m.gguf; \
    url=$(sed -n 's/^# url: //p' SHA256SUMS); \
    mirror=$(sed -n 's/^# mirror: //p' SHA256SUMS); \
    curl -fL --proto '=https' --proto-redir '=https' --retry 3 -sS -o "$file" "$url" \
      || curl -fL --proto '=https' --proto-redir '=https' --retry 3 -sS -o "$file" "$mirror"; \
    sha256sum -c --strict SHA256SUMS

FROM ghcr.io/ggml-org/llama.cpp:server-b13258@sha256:9547102e04ebb17443c8251ee0dd7fddfe4ecfe5a770d8a8dfba6ad12abc84b0
# The directory is made first: a COPY --chmod on a file would otherwise give the directory it creates the same mode.
RUN install -d -o root -g root -m 0555 /models
COPY --from=weights --chmod=0444 /weights/qwen2.5-1.5b-instruct-q4_k_m.gguf /models/qwen2.5-1.5b-instruct-q4_k_m.gguf
# The image sets no user: nobody, which owns nothing in it.
USER 65534:65534
