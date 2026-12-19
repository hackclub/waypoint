FROM node:22-bookworm-slim AS website-build
WORKDIR /workspace/website
COPY website/package.json website/package-lock.json ./
RUN npm ci
COPY website ./
RUN npm run build

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY app ./app
COPY scripts ./scripts
COPY --from=website-build /workspace/website/dist ./website/dist
EXPOSE 3000
USER node
CMD ["node", "app/server.mjs"]
