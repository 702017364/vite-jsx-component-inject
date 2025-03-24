export default class Prefix { 
  private list: string[] = []

  push(value: string) { 
    this.list.push(value)
  }

  back() { 
    this.list.pop()
  }

  valueOf(target: string) { 
    const prefix = this.list.join('.')
    return prefix
      ? target
        ? prefix + '.' + target
        : prefix
      : target
  }

  clear() { 
    this.list = []
  }
}