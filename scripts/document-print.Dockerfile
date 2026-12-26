FROM ubuntu:24.04

RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
       libreoffice-writer libreoffice-calc libreoffice-impress fonts-liberation fonts-noto-core \
    && rm -rf /var/lib/apt/lists/*

ENV LANG=C.UTF-8
