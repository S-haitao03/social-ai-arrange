const api = require('../../utils/api.js');
const app = getApp();

const GENDERS = [
  { value: 'unknown', label: '未设置' },
  { value: 'male', label: '男' },
  { value: 'female', label: '女' },
];

Page({
  data: {
    user: {},
    form: { nickname: '', bio: '', city: '' },
    interestsStr: '',
    genderLabels: GENDERS,
    genderIndex: 0,
    saving: false,
  },

  onShow() {
    this.load();
  },

  load() {
    api
      .get('/api/user/profile')
      .then((res) => {
        const u = res.user;
        const idx = Math.max(
          0,
          GENDERS.findIndex((g) => g.value === u.gender)
        );
        const interests = (u.interests || []).join(',');
        this.setData({
          user: u,
          form: {
            nickname: u.nickname || '',
            bio: u.bio || '',
            city: u.city || '',
          },
          interestsStr: interests,
          genderIndex: idx === -1 ? 0 : idx,
        });
        wx.setStorageSync('user', u);
        app.globalData.user = u;
      })
      .catch((e) => wx.showToast({ title: e.message, icon: 'none' }));
  },

  onNick(e) {
    this.setData({ 'form.nickname': e.detail.value });
  },
  onCity(e) {
    this.setData({ 'form.city': e.detail.value });
  },
  onBio(e) {
    this.setData({ 'form.bio': e.detail.value });
  },
  onInterests(e) {
    this.setData({ interestsStr: e.detail.value });
  },

  onGender(e) {
    const i = Number(e.detail.value);
    this.setData({ genderIndex: i });
  },

  save() {
    const g = GENDERS[this.data.genderIndex].value;
    const parts = (this.data.interestsStr || '')
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    this.setData({ saving: true });
    api
      .put('/api/user/profile', {
        nickname: this.data.form.nickname,
        gender: g,
        bio: this.data.form.bio,
        city: this.data.form.city,
        interests: parts,
      })
      .then((res) => {
        wx.showToast({ title: '已保存', icon: 'success' });
        this.setData({ user: res.user, saving: false });
        wx.setStorageSync('user', res.user);
        app.globalData.user = res.user;
        app.notifyPartnership();
      })
      .catch((e) => {
        this.setData({ saving: false });
        wx.showToast({ title: e.message, icon: 'none' });
      });
  },

  copyCode() {
    const c = this.data.user.inviteCode;
    if (!c) return;
    wx.setClipboardData({
      data: c,
      success: () => wx.showToast({ title: '已复制', icon: 'none' }),
    });
  },
});
