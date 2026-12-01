// The test run's reporter for `devlyn-plugin test`: one JSON line for each test's end and each
// line its process wrote to stderr, which the command reads.
function said(error) {
  const cause = error?.cause;
  const text = cause instanceof Object && "message" in cause ? cause.message : (cause ?? error?.message);
  return String(text ?? "failed").slice(0, 4000);
}

export default async function* reporter(source) {
  for await (const { type, data } of source) {
    if ((type === "test:pass" || type === "test:fail") && data.details?.type !== "suite") {
      const { name, file, nesting, skip, todo } = data;
      const failure = type === "test:fail" ? said(data.details?.error) : undefined;
      yield `${JSON.stringify({ type, name, file, nesting, skipped: Boolean(skip || todo), failure })}\n`;
    } else if (type === "test:fail") {
      yield `${JSON.stringify({ type, name: data.name, file: data.file, nesting: data.nesting, failure: said(data.details?.error) })}\n`;
    } else if (type === "test:stderr") {
      yield `${JSON.stringify({ type, text: String(data.message) })}\n`;
    }
  }
}
