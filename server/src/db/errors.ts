// What a caller can do something about. No message holds anything from an invoice.

class CloudError extends Error {
  constructor(message: string) {
    super(message)
    this.name = new.target.name
  }
}

// No such business or invoice. Another business's row is the same as none.
export class NotFoundError extends CloudError {
  constructor() {
    super("There's no such record.")
  }
}

export class BusinessStoppedError extends CloudError {
  constructor() {
    super("This business is stopped.")
  }
}

export class InvoiceChangedError extends CloudError {
  constructor() {
    super("This invoice was already sent with other content.")
  }
}

export class NumberTakenError extends CloudError {
  constructor() {
    super("Another invoice from these books was sent with this number.")
  }
}

export class InvoiceVoidError extends CloudError {
  constructor() {
    super("This invoice is void.")
  }
}

export class LinkClosedError extends CloudError {
  constructor() {
    super("This invoice's link is closed.")
  }
}

export class InvoiceTooLargeError extends CloudError {
  constructor() {
    super("This invoice is too large to send.")
  }
}

export class AmountError extends CloudError {
  constructor() {
    super("An amount must be a whole number that isn't negative and can be read exactly.")
  }
}
