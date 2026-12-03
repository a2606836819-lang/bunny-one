// KeyGuard 桌面客户端发行信息集中配置。
// 候选包通过 KG-REL-001 并批准公开前，downloadApproved 必须保持 false。
export const keyguardRelease = Object.freeze({
  productName: 'KeyGuard Windows 版',
  version: 'v1.0.0-rc.3',
  releaseType: '候选测试版本',
  releaseReview: '待完成 KG-REL-001 发行检查',
  fileName: 'KeyGuard_1.0.0_rc.3_candidate.zip',
  downloadPath: '/downloads/keyguard/KeyGuard_1.0.0_rc.3_candidate.zip',
  fileSizeBytes: 20_216_623,
  sha256: '0627BEA584B6FCA94E5F617B41FA5C9AB91F5804C828A4E4DD36DF075D23977C',
  systemRequirement: 'Windows 10 / 11，64 位（目标系统；完整兼容性仍待实机验收）',
  trial: '首次运行提供 3 天免费试用',
  unzipInstructions: '发行后可用 Windows 资源管理器解压 ZIP，再运行文件夹中的 KeyGuard.exe；首次启动请阅读并接受使用说明与免责声明。',
  downloadApproved: false,
});
