/**
 * Worker 运行环境。
 *
 * 只声明边缘侧真正会用到的变量；正式 Node 服务不读取这些字段。
 */

export type EdgeEnv = {
  RUNMODE?: string;
  DATABASE_URL?: string;
  JWT_SECRET?: string;
  JWT_EXPIRES_IN?: string;
  JWT_REFRESH_EXPIRES_IN?: string;
  EDGE_ALLOW_SUPER?: string;
};
