FROM node:22-alpine AS node
WORKDIR /deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM apache/hop:2.20.0

USER root
RUN apk add --no-cache libstdc++ libgcc
USER hop

COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN /usr/local/bin/node --version && test -x /opt/hop/hop-run.sh
WORKDIR /app
COPY --from=node /deps/node_modules ./node_modules
COPY hop/comercial ./hop/comercial
COPY hop/financeiro ./hop/financeiro
COPY scripts/validate-commercial-hop-run.mjs scripts/import-hop-commercial.mjs scripts/audit-hop-exports.mjs scripts/run-commercial-hop-worker.mjs ./scripts/
COPY scripts/run-finance-hop.mjs scripts/import-hop-finance.mjs ./scripts/
COPY scripts/import-hop-obras.mjs ./scripts/
COPY scripts/hop-queue-write.mjs ./scripts/
COPY scripts/hop-execution-log.mjs ./scripts/
ENV HOP_OPTIONS="-Xms128m -Xmx1024m"
ENV COMMERCIAL_HOP_EXECUTABLE="/usr/local/bin/node"
ENV COMMERCIAL_HOP_ARGS='["scripts/validate-commercial-hop-run.mjs","--apply"]'
ENTRYPOINT ["/usr/local/bin/node"]
CMD ["scripts/run-commercial-hop-worker.mjs"]
