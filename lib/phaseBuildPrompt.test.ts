import { assertEquals } from "jsr:@std/assert@1";
import { phaseBuildPrompt, phaseBuildSeed } from "./phaseBuildPrompt.ts";

Deno.test("the build is sent the phase's own note, where its limits often stand", () => {
  const block = { split_type: "Upper/Lower", emphasis: "fat loss", note: "No spinal loading or jumping. Go slow." };
  const note = phaseBuildSeed({ name: "Base", training_block: block, training_directive: "RIR 2, machines first." }).note!;
  assertEquals(note.includes("RIR 2, machines first. No spinal loading or jumping. Go slow. Follow that exact split"), true);
  assertEquals(phaseBuildPrompt(note).startsWith("Design my training split."), true);
});

Deno.test("a phase with no note reads as before, and a note the line already says is not sent twice", () => {
  const say = (note: string | null) => phaseBuildSeed({ name: "Base", training_block: { note }, training_directive: "No jumping." }).note;
  assertEquals(say(null), 'Build the training split for the "Base" phase of my current program. No jumping. Follow that exact split and cadence.');
  assertEquals(say("No jumping."), say(null));
});
