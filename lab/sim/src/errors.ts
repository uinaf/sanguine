/** An error and everything that caused it. */
export function chainOf(error: Error): ReadonlyArray<Error> {
  const chain = [error];

  for (let next = error.cause; Error.isError(next); next = next.cause) {
    chain.push(next);
  }

  return chain;
}

export const sayError = (error: Error): string =>
  chainOf(error)
    .map(({ message }) => message)
    .join(", because ");
