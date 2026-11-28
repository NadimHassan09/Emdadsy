/** Remove the machine-readable `[[se:{...}]]` block packed into carrier error text. */
export function stripPackedErrorBlock(text: string | null | undefined): string {
  return (text ?? '').replace(/\s*\[\[se:[\s\S]*?\]\]\s*$/, '').trim();
}
