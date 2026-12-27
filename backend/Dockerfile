# LUCI backend — Express (Node). Puerto 5001. Bedrock + MongoDB + AEAT (cert FNMT montado en /app/certs).
FROM node:20-slim
# pdftoppm: el lector local de documentos (services/lectorLocal.js) lee paginas como imagen.
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev
COPY . .
EXPOSE 5001
CMD ["node", "src/app.js"]
