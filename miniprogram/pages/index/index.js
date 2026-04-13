const api = require('../../utils/api.js');
const app = getApp();

Page({
  data: {
    partnership: null,
    myId: null,
    bindCode: '',
    myAvatar: '',
    defaultAvatar:
      'https://mmbiz.qpic.cn/mmbiz/icTdbqMLcApXxLWJlLpvIjQpLp6Ev0p0z/0?wx_fmt=png',
  },

  onShow() {
    this.sync();
  },

  onPartnershipUpdate() {
    this.sync();
  },

  sync() {
    const user = wx.getStorageSync('user') || app.globalData.user;
    this.setData({ 
      myId: user && user.id, 
      myAvatar: user && user.avatar,
    });
    app
      .fetchPartnership()
      .then((p) => {
        this.setData({ partnership: p });
      })
      .catch(() => {
        // do nothing
      });
  },

  onBindInput(e) {
    this.setData({ bindCode: e.detail.value });
  },

  onBind() {
    const code = (this.data.bindCode || '').trim().toUpperCase();
    if (code.length < 6) { // 邀请码长度改为 6 位
      wx.showToast({ title: '请输入 6 位邀请码', icon: 'none' });
      return;
    }
    api
      .post('/api/bind/invite', { inviteCode: code }) // 调用新的绑定接口
      .then((res) => {
        wx.showToast({ title: '绑定成功', icon: 'success' });
        app.globalData.partnership = {
          id: res.partnership.id,
          source: res.partnership.source,
          status: 'active',
          inviteCode: res.partnership.inviteCode, // 新增 inviteCode 字段
          terminateRequestedBy: null,
          partner: res.partnership.partner,
        };
        this.setData({ partnership: app.globalData.partnership, bindCode: '' });
        wx.switchTab({ url: '/pages/plan/plan' });
      })
      .catch((e) => wx.showToast({ title: e.message, icon: 'none' }));
  },

  goPlan() {
    wx.switchTab({ url: '/pages/plan/plan' });
  },

  goMine() {
    wx.switchTab({ url: '/pages/mine/mine' });
  },

  requestTerminate() {
    wx.showModal({
      title: '发起解约',
      content: '解约需对方同意，确认发起？',
      success: (r) => {
        if (!r.confirm) return;
        api
          .post('/api/terminate/request')
          .then(() => {
            wx.showToast({ title: '已发起', icon: 'none' });
            app.fetchPartnership().then((p) => this.setData({ partnership: p }));
          })
          .catch((e) => wx.showToast({ title: e.message, icon: 'none' }));
      },
    });
  },

  confirmTerminate() {
    api
      .post('/api/terminate/confirm')
      .then(() => {
        wx.showToast({ title: '已解约', icon: 'success' });
        app.globalData.partnership = null;
        this.setData({ partnership: null });
        this.sync();
      })
      .catch((e) => wx.showToast({ title: e.message, icon: 'none' }));
  },

  cancelTerminate() {
    api
      .post('/api/terminate/cancel')
      .then(() => {
        wx.showToast({ title: '已撤销', icon: 'none' });
        app.fetchPartnership().then((p) => this.setData({ partnership: p }));
      })
      .catch((e) => wx.showToast({ title: e.message, icon: 'none' }));
  },
});
