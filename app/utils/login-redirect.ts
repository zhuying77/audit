/** 登录后要去的地方：回跳地址只接受站内相对路径；没有回跳地址、或不合格，一律回首页。
 *  合格的回跳地址：以 / 开头，且第二个字符不是 / 或 \——以 // 或 /\ 开头的是站外地址，完整网址不以 / 开头，都不算。
 *  另外不含空白、控制字符与反斜杠：浏览器解析地址时会删掉制表符与换行、把反斜杠当成斜杠，
 *  形如「/<制表符>/站外地址」的写法也会被解析成跨站地址。
 *  回跳地址来自查询串，谁都能改，所以用在哪都先过这一道；登录页、应用内跳转与登录后的去向共用它 */
export function loginRedirectTarget(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value[1] === '/' || value[1] === '\\') return '/'
  return /[\s\p{Cc}\\]/u.test(value) ? '/' : value
}
