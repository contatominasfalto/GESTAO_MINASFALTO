FROM node:22-bookworm-slim AS node
FROM apache/hop:2.20.0

COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY hop/comercial ./hop/comercial
COPY scripts/validate-commercial-hop-run.mjs ./scripts/
ENV HOP_OPTIONS="-Xms128m -Xmx1024m"
ENTRYPOINT ["/usr/local/bin/node"]
CMD ["scripts/validate-commercial-hop-run.mjs"]
