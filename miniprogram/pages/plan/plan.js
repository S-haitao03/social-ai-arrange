const api = require('../../utils/api.js');
const app = getApp();

Page({
  data: {
    partnership: null,
    plan: null,
    summary: '',
    loading: false,
  },

  onShow() {
    this.refresh();
  },

  onPartnershipUpdate() {
    this.refresh();
  },

  refresh() {
    app.fetchPartnership().then((p) => {
      this.setData({ partnership: p });
      if (p && p.status === 'active') {
        this.loadPlan();
      } else {
        this.setData({ plan: null, summary: '' });
      }
    });
  },

  loadPlan() {
    this.setData({ loading: true });
    api
      .get('/api/plan/suggestions')
      .then((data) => {
        this.setData({
          plan: data,
          summary: data.summary || '',
          loading: false,
        });
      })
      .catch((e) => {
        this.setData({ loading: false });
        wx.showToast({ title: e.message, icon: 'none' });
      });
  },
});
