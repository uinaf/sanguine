export function multiply(left: number, right: number): number {
  const first = left;

  return first * right;
}

export function multiplyAgain(left: number, right: number): number {
  const first = left;

  return first * right;
}

export async function multiplyLater(left: number, right: number): Promise<number> {
  return left * right;
}
