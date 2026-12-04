export const capitalize = (text: string) => 
  text.slice(0, 1).toLocaleUpperCase() + text.slice(1)

const re_camel_case = /(?:^|-)([a-z])/g

export const toCamelCase = (text: string) => 
  text.replace(re_camel_case, (_match, letter: string) => letter.toLocaleUpperCase())

export const re_sep = /[\//]+/g