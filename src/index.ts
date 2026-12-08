import "dotenv/config";

export interface CliOptions {
  targetDate: string;
  dataDir: string;
  outputDir: string;
  sendLark: boolean;
}

export function parseCliArgs(argv: string[]): CliOptions {
  let targetDate = "2026-12-07";
  let sendLark = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--date" && argv[i + 1]) {
      targetDate = argv[i + 1]!;
      i++;
    } else if (arg === "--send-lark") {
      sendLark = true;
    }
  }

  return {
    targetDate,
    dataDir: process.env.DATA_DIR || "./data",
    outputDir: process.env.OUTPUT_DIR || "./output",
    sendLark,
  };
}

function main(): void {
  const options = parseCliArgs(process.argv.slice(2));
  console.log(
    `Morning Sales Brief Bot initialized (targetDate=${options.targetDate}, dataDir=${options.dataDir}, outputDir=${options.outputDir})`
  );
  console.log("Pipeline modules will be wired in Phase 2–5.");
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, "/")}`) {
  main();
}
