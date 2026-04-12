const api = require('../../utils/api.js');
const app = getApp();

Page({
  data: {
    partnership: null,
    myId: null,
    candidate: null,
    matchHint: '',
    bindCode: '',
    canMatch: true,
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
    const canMatch = !!(user && (user.gender === 'male' || user.gender === 'female'));
    this.setData({ myId: user && user.id, canMatch });
    app
      .fetchPartnership()
      .then((p) => {
        this.setData({ partnership: p });
        if (!p && canMatch) this.loadCandidate();
      })
      .catch(() => {
        if (canMatch) this.loadCandidate();
      });
  },

  loadCandidate() {
    if (this.data.partnership) return;
    if (!this.data.canMatch) return;
    api
      .get('/api/match/next')
      .then((res) => {
        this.setData({
          candidate: res.candidate,
          matchHint: res.message || '',
        });
      })
      .catch((e) => {
        wx.showToast({ title: e.message, icon: 'none' });
      });
  },

  onLike() {
    const c = this.data.candidate;
    if (!c) return;
    api
      .post('/api/match/like', { targetId: c.id })
      .then((res) => {
        if (res.matched) {
          wx.showToast({ title: '匹配成功', icon: 'success' });
          app.globalData.partnership = {
            id: res.partnership.id,
            source: res.partnership.source,
            status: 'active',
            terminateRequestedBy: null,
            partner: res.partnership.partner,
          };
          this.setData({ partnership: app.globalData.partnership, candidate: null });
          wx.switchTab({ url: '/pages/plan/plan' });
        } else {
          wx.showToast({ title: res.message || '已发送', icon: 'none' });
          this.loadCandidate();
        }
      })
      .catch((e) => wx.showToast({ title: e.message, icon: 'none' }));
  },

  onBindInput(e) {
    this.setData({ bindCode: e.detail.value });
  },

  onBind() {
    const code = (this.data.bindCode || '').trim().toUpperCase();
    if (code.length < 4) {
      wx.showToast({ title: '请输入邀请码', icon: 'none' });
      return;
    }
    api
      .post('/api/bind', { inviteCode: code })
      .then((res) => {
        wx.showToast({ title: '绑定成功', icon: 'success' });
        app.globalData.partnership = {
          id: res.partnership.id,
          source: res.partnership.source,
          status: 'active',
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
