/** Bad money input or a result out of range. `field` is a path such as `lines[2].quantity`. */
export class MoneyError extends Error {
  readonly field: string

  constructor(field: string, problem: string) {
    super(`${field} ${problem}`)
    this.name = "MoneyError"
    this.field = field
  }
}
