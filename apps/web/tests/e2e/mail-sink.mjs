// Servidor SMTP falso para os testes de ponta a ponta: guarda os e-mails num arquivo JSON.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { simpleParser } from "mailparser";
import { SMTPServer } from "smtp-server";

const outDir = path.resolve(import.meta.dirname, ".mail");
const outFile = path.join(outDir, "messages.json");
mkdirSync(outDir, { recursive: true });
const messages = [];
writeFileSync(outFile, "[]");

const server = new SMTPServer({
  authOptional: true,
  disabledCommands: ["STARTTLS"],
  onData(stream, _session, callback) {
    simpleParser(stream)
      .then((mail) => {
        messages.push({ to: mail.to?.text ?? "", subject: mail.subject ?? "", text: mail.text ?? "" });
        writeFileSync(outFile, JSON.stringify(messages, null, 2));
        callback();
      })
      .catch(callback);
  },
});
const port = Number(process.env.MAIL_SINK_PORT ?? 2525);
server.listen(port, "127.0.0.1", () => console.log(`mail-sink ouvindo em ${port}`));
