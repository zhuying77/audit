// pdfmake（PDF（便携文档格式）排版库）0.3.x 不随包发布 TypeScript（类型脚本）声明——服务端入口
// js/index.js 导出单例（无默认类）。这里只对本仓库实际用到的面做最小声明：setFonts（登记字体文件）、
// setLocalAccessPolicy/setUrlAccessPolicy（资源访问策略——服务端渲染只允许读仓库内字体文件）、
// createPdf（排版并返回服务端文档）。docDefinition（文档定义）是深层的纯数据对象，调用侧自管形状
//（构造处有注释与测试覆盖），这里按 unknown 收口，不做逐键镜像。
// 放在 shared/types 的原因：消费方 server/utils/report-output-service.ts 会被应用侧类型项目
//（app tsconfig 经页面 import type 与路由类型引用连带编译）和服务端项目同时拉进程序——只有
// shared/**/*.d.ts 是两个项目的公共包含面；放 server/types 时应用侧项目看不到，pdfmake 会报 TS7016。
declare module 'pdfmake' {
  /** 一个字体族的可选字重（服务器上的字体文件路径——Node 环境直接读磁盘） */
  interface PdfMakeFontFiles {
    normal: string
    bold?: string
    italics?: string
    boldItalics?: string
  }

  /** 服务端输出文档（getBuffer 拿到整份 PDF（便携文档格式）字节） */
  interface PdfMakeServerDocument {
    getBuffer(): Promise<Buffer>
  }

  const pdfmake: {
    /** 登记字体：字体族名 → 各字重的字体文件路径 */
    setFonts(fonts: Record<string, PdfMakeFontFiles>): void
    /** 本地文件访问策略：渲染期要读的字体等文件路径先过这道闸（true＝允许） */
    setLocalAccessPolicy(policy: (path: string) => boolean): void
    /** 外部 URL（统一资源定位地址）访问策略：本仓库不取外部资源，恒 false */
    setUrlAccessPolicy(policy: (url: string) => boolean): void
    /** 排版并生成 PDF（便携文档格式）：返回服务端文档（再取字节） */
    createPdf(docDefinition: unknown, options?: unknown): Promise<PdfMakeServerDocument>
  }

  export default pdfmake
}
