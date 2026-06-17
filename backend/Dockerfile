FROM python:3.12-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    nmap whatweb curl iputils-ping \
    hackrf libusb-1.0-0 udev \
    whois dnsutils \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
# Installed with --no-deps: this package's declared numpy==1.21.5 dependency
# has no prebuilt wheel for this Python version and isn't actually used by
# the RPC client / gui_pb2 modules we import (only pyserial + protobuf are,
# both already in requirements.txt above).
RUN pip install --no-cache-dir --no-deps flipperzero-protobuf==0.1.20221108

COPY . .

RUN mkdir -p /app/data

EXPOSE 8000

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
