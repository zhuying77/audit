// fontkit v3（字体解析库——pdfmake→pdfkit 的既有传递依赖）不随包发布 TypeScript（类型脚本）声明。
// 本仓库只在 pdf-lib（PDF〔便携文档格式〕处理库）注册字体实例时用到它（create 一个字体对象）；
// pdf-lib 期望的 Fontkit 接口是它自己内嵌的深结构，注册处经 Parameters 收窄对齐（见
// report-output-service.ts 的 registerFontkit 调用），这里只声明实际用到的面。
declare module 'fontkit' {
  /** 从字体字节解析字体对象（pdf-lib 嵌入自定义字体用） */
  export function create(buffer: Uint8Array, postscriptName?: string): unknown
}
