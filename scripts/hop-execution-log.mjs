const secrets = Object.entries(process.env)
  .filter(([name, value]) => /KEY|TOKEN|SECRET|PASSWORD|POSTGRES_URL|QUEUE_URL|DATABASE_URL/i.test(name) && value?.length >= 6)
  .flatMap(([name, value]) => {
    if (!name.endsWith("_URL")) return [value];
    try {
      const password = new URL(value).password;
      return password ? [value, password, decodeURIComponent(password)] : [value];
    } catch {
      return [value];
    }
  })
  .filter(value => value.length >= 6)
  .sort((left, right) => right.length - left.length);

function redact(line) {
  for (const secret of secrets) line = line.replaceAll(secret, "[oculto]");
  return line.replace(/\b(postgres(?:ql)?:\/\/)[^\s@]+@/gi, "$1[oculto]@")
    .replace(/((?:authorization|x-api-key)\s*[:=]\s*)(?:bearer\s+)?[^\s,;]+/gi, "$1[oculto]");
}

export function createHopExecutionLog(db, id, stage, number) {
  const pending = [];
  return {
    append(origin, line) {
      const mensagem = redact(line.replaceAll("\0", ""));
      pending.push({ criado_em: new Date().toISOString(), origem: origin, mensagem });
      (origin === "stderr" ? console.error : console.log)(mensagem);
    },
    async flush() {
      while (pending.length) {
        const batch = pending.splice(0, 200);
        try {
          await db.query(
            `INSERT INTO crti_homologacao.hop_execucao_logs
              (execucao_id, modulo, tentativa, criado_em, origem, mensagem)
             SELECT $1, $2, $3, criado_em, origem, mensagem
             FROM jsonb_to_recordset($4::jsonb) AS linhas(criado_em timestamptz, origem text, mensagem text)`,
            [id, stage, number, JSON.stringify(batch)],
          );
        } catch (error) {
          pending.unshift(...batch);
          throw error;
        }
      }
    },
  };
}
