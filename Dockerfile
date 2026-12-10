# Pulse Chat — runs anywhere Docker runs. Pure-Python server, no build step.
FROM python:3.12-alpine

WORKDIR /app
COPY server.py ./
COPY public ./public

# Data (accounts + messages) persists here — mount a volume to keep it.
RUN mkdir -p /data && chown -R nobody:nogroup /data /app
VOLUME ["/data"]
ENV PULSE_DATA=/data/data.json \
    PORT=8080 \
    HOST=0.0.0.0

EXPOSE 8080
USER nobody
CMD ["python3", "server.py"]
