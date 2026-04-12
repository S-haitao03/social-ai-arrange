const { API_BASE } = require('../config.js');

function getToken() {
  return wx.getStorageSync('token') || '';
}

function request(method, path, data) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: API_BASE + path,
      method,
      data: data || {},
      header: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + getToken(),
      },
      success(res) {
        if (res.statusCode === 401) {
          wx.removeStorageSync('token');
          wx.removeStorageSync('user');
          reject(new Error('请重新登录'));
          return;
        }
        if (res.statusCode >= 400) {
          reject(new Error((res.data && res.data.error) || '请求失败'));
          return;
        }
        resolve(res.data);
      },
      fail(err) {
        reject(new Error(err.errMsg || '网络错误'));
      },
    });
  });
}

function buildGet(p, query) {
  if (!query || !Object.keys(query).length) return p;
  const qs = Object.keys(query)
    .map((k) => k + '=' + encodeURIComponent(query[k]))
    .join('&');
  return p + (p.indexOf('?') >= 0 ? '&' : '?') + qs;
}

module.exports = {
  get: (p, query) => request('GET', buildGet(p, query)),
  post: (p, d) => request('POST', p, d),
  put: (p, d) => request('PUT', p, d),
  API_BASE,
};
