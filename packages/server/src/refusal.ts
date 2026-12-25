/** Something that the person can put right. The command prints only its sentence. */
export class Refusal extends Error {
  override readonly name = "Refusal";
}
