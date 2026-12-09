const { defineConfig } = require('@vue/cli-service');
const CompressionWebpackPlugin = require('compression-webpack-plugin');

module.exports = defineConfig({
  transpileDependencies: true,
  // 静态目录位于 ooverse 同级，相对资源地址兼容普通环境和 UAT 网关。
  publicPath: process.env.NODE_ENV === 'production' ? './' : '/',
  outputDir: 'dist/network_resource',
  assetsDir: 'static',
  lintOnSave: false,
  productionSourceMap: false,
  chainWebpack(config) {
    config.plugin('define').tap((definitions) => {
      Object.assign(definitions[0], {
        __VUE_OPTIONS_API__: 'true',
        __VUE_PROD_DEVTOOLS__: 'false',
        __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false'
      });
      return definitions;
    });
    if (process.env.NODE_ENV === 'production') {
      config.plugin('compressionPlugin').use(CompressionWebpackPlugin, [{
        threshold: 10240,
        test: /\.(js|css|html)$/
      }]);
    }
  }
});
