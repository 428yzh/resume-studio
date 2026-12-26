FROM python:3.11-slim

WORKDIR /app

# aiosqlite 需要 libsqlite3；asyncpg 是纯 wheel，不用额外系统依赖
RUN apt-get update && apt-get install -y --no-install-recommends \
    libsqlite3-dev \
    && rm -rf /var/lib/apt/lists/*

# Install Python dependencies (Tsinghua mirror + BuildKit cache mount:
# cached wheels survive layer invalidation; no --no-cache-dir or the mount stays empty)
COPY requirements.txt .
RUN --mount=type=cache,target=/root/.cache/pip pip install -i https://pypi.tuna.tsinghua.edu.cn/simple -r requirements.txt

# Copy application code
COPY app/ ./app/

# Expose API port
EXPOSE 8001

# Run with uvicorn
# --proxy-headers：nginx 反代后取真实客户端 IP（登录/注册限流按 IP 计数；
#   不信任转发头的话所有人会被算成 nginx 容器的一个 IP）
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001", "--proxy-headers", "--forwarded-allow-ips=*"]
