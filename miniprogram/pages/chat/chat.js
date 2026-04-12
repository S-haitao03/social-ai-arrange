const api = require('../../utils/api.js');
const app = getApp();

Page({
  data: {
    partnership: null,
    myId: null,
    messages: [],
    input: '',
    scrollTo: '',
    lastId: 0,
    timer: null,
  },

  onShow() {
    const user = wx.getStorageSync('user') || app.globalData.user;
    this.setData({ myId: user && user.id });
    app.fetchPartnership().then((p) => {
      this.setData({ partnership: p, messages: [], lastId: 0 });
      if (p && p.status === 'active') {
        this.poll();
        this.startPoll();
      } else {
        this.stopPoll();
      }
    });
  },

  onHide() {
    this.stopPoll();
  },

  onUnload() {
    this.stopPoll();
  },

  startPoll() {
    this.stopPoll();
    this._timer = setInterval(() => this.poll(), 3000);
  },

  stopPoll() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  },

  poll() {
    if (!this.data.partnership || this.data.partnership.status !== 'active') return;
    api
      .get('/api/chat/messages', { afterId: this.data.lastId })
      .then((res) => {
        const list = res.messages || [];
        if (!list.length) return;
        const merged = this.data.messages.concat(list);
        const lastId = merged.length ? merged[merged.length - 1].id : this.data.lastId;
        this.setData({
          messages: merged,
          lastId: lastId,
          scrollTo: 'm-' + lastId,
        });
      })
      .catch(() => {});
  },

  onInput(e) {
    this.setData({ input: e.detail.value });
  },

  send() {
    const text = (this.data.input || '').trim();
    if (!text) return;
    api
      .post('/api/chat/send', { content: text })
      .then((res) => {
        const m = res.message;
        const merged = this.data.messages.concat([m]);
        this.setData({
          input: '',
          messages: merged,
          lastId: m.id,
          scrollTo: 'm-' + m.id,
        });
      })
      .catch((e) => wx.showToast({ title: e.message, icon: 'none' }));
  },
});
