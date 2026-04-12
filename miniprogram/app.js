const api = require('./utils/api.js');

App({
  globalData: {
    user: null,
    partnership: null,
  },

  onLaunch() {
    this.ensureLogin();
  },

  ensureLogin() {
    const token = wx.getStorageSync('token');
    if (token) {
      this.refreshProfile();
      return;
    }
    wx.login({
      success: (r) => {
        const code = r.code || 'devcode';
        api
          .post('/api/auth/login', { code })
          .then((data) => {
            wx.setStorageSync('token', data.token);
            wx.setStorageSync('user', data.user);
            this.globalData.user = data.user;
            this.notifyPartnership();
          })
          .catch((e) => {
            console.error(e);
            wx.showToast({ title: e.message || '登录失败', icon: 'none' });
          });
      },
      fail: () => {
        api
          .post('/api/auth/login', { code: 'fallback' })
          .then((data) => {
            wx.setStorageSync('token', data.token);
            wx.setStorageSync('user', data.user);
            this.globalData.user = data.user;
            this.notifyPartnership();
          })
          .catch(console.error);
      },
    });
  },

  refreshProfile() {
    return api
      .get('/api/user/profile')
      .then((data) => {
        this.globalData.user = data.user;
        wx.setStorageSync('user', data.user);
        this.notifyPartnership();
        return data.user;
      })
      .catch(() => {});
  },

  fetchPartnership() {
    return api
      .get('/api/partnership')
      .then((data) => {
        this.globalData.partnership = data.partnership;
        return data.partnership;
      })
      .catch(() => {
        this.globalData.partnership = null;
        return null;
      });
  },

  notifyPartnership() {
    this.fetchPartnership().then(() => {
      const pages = getCurrentPages();
      const cur = pages[pages.length - 1];
      if (cur && typeof cur.onPartnershipUpdate === 'function') {
        cur.onPartnershipUpdate();
      }
    });
  },
});
