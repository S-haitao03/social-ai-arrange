const api = require('../../utils/api.js');
const app = getApp();

Page({
  data: {
    partnership: null,
    plan: null,
    summary: '',
    loading: false,
    customLocs: [],
    inputLoc: '',
    inputTime: '12:00',
    locType: 'restaurant',
    locTypes: [
      { value: 'restaurant', label: '餐厅' },
      { value: 'spot', label: '景点' },
    ],
    typeIndex: 0,
    activeTab: 'custom', // 默认显示心愿地点
    markers: [],
    polyline: [],
    mapCenter: { latitude: 39.908823, longitude: 116.397470 }, // 默认北京
    totalDistance: '0',
    aiKeyword: '',
    aiLoading: false,
    showEditModal: false,
    editingItem: null,
    editingName: '',
    editingTime: '12:00',
    isAdding: false, // 是否是添加模式
  },

  onShow() {
    this.refresh();
  },

  onAIInput(e) {
    this.setData({ aiKeyword: e.detail.value });
  },

  planWithAIKeywords() {
    if (this.data.aiLoading) return; // 防止重复点击

    const msg = (this.data.aiKeyword || '').trim();
    if (!msg) {
      wx.showToast({ title: '请输入你的约会想法', icon: 'none' });
      return;
    }

    this.setData({ aiLoading: true });
    api.post('/api/plan/ai-chat', { message: msg })
      .then((res) => {
        this.setData({ 
          aiLoading: false, 
          aiKeyword: '',
          activeTab: 'itinerary', // 1. 立即跳转到“详细行程”
          loading: true,         // 2. 显示加载状态
          plan: null,            // 3. 清空旧的行程方案
          markers: [],           // 4. 清空旧的地图标记
          polyline: []           // 5. 清空旧的地图路线
        });
        
        wx.showToast({ title: `AI 已规划 ${res.count} 个地点`, icon: 'success' });
        
        // 6. 重新拉取所有数据（包括最新的行程建议）
        this.refresh();
      })
      .catch((e) => {
        this.setData({ aiLoading: false });
        // 如果是限流错误，给出更友好的提示
        if (e.message.includes('429')) {
          wx.showModal({
            title: 'AI 忙碌中',
            content: '由于请求过多，AI 暂时无法响应。我们已为您切换至本地基础规划逻辑，您可以稍后再次尝试“重新规划”。',
            showCancel: false,
            confirmText: '我知道了'
          });
          this.refresh(); // 即使 AI 失败，也刷新一下显示本地兜底方案
        } else {
          wx.showToast({ title: e.message, icon: 'none' });
        }
      });
  },

  onTimeChange(e) {
    this.setData({ inputTime: e.detail.value });
  },

  onPartnershipUpdate() {
    this.refresh();
  },

  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ activeTab: tab });
    
    // 如果切换到总览页，强制重新缩放地图以包含所有点
    if (tab === 'overview' && this.data.markers.length > 0) {
      setTimeout(() => {
        this.applyMapZoom(this.data.markers);
      }, 600); // 增加延迟确保 Tab 切换动画完成
    }
  },

  refresh() {
    this.setData({ loading: true });
    app.fetchPartnership().then((p) => {
      this.setData({ partnership: p });
      if (p && p.status === 'active') {
        // 1. 加载地点数据（核心行程数据）
        this.loadCustomLocs().then(() => {
          // 行程数据加载完就关闭核心加载状态，让用户先看到列表
          this.setData({ loading: false });
          
          // 2. 异步加载 AI 总结和景点百科（辅助信息）
          api.get('/api/plan/suggestions').then(data => {
            this.setData({ plan: data, summary: data.summary || '' });
          }).catch(e => console.warn('AI 建议加载失败:', e.message));
        }).catch(e => {
          this.setData({ loading: false });
          wx.showToast({ title: '加载失败', icon: 'none' });
        });
      } else {
        this.setData({ plan: null, summary: '', customLocs: [], loading: false, markers: [], polyline: [], totalDistance: '0' });
      }
    });
  },

  loadPlan() {
    // 这个方法现在只在智能规划完成后调用一次，用于拉取 AI 总结
    return api.get('/api/plan/suggestions').then((data) => {
      this.setData({
        plan: data,
        summary: data.summary || '',
        loading: false,
      });
    });
  },

  // 计算两点间距离 (KM)
  getDistance(lat1, lon1, lat2, lon2) {
    const R = 6371; // 地球半径
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  },

  updateMap(locs) {
    console.log('正在根据行程点更新地图:', locs);
    if (!locs || !locs.length) {
      this.setData({ markers: [], polyline: [], totalDistance: '0' });
      return;
    }

    // 1. 严格排序
    const sortedLocs = [...locs].sort((a, b) => (a.time || '00:00').localeCompare(b.time || '00:00'));

    // 2. 生成标记点
    const points = [];
    const usedCoords = new Set();
    
    sortedLocs.forEach((item, index) => {
      // 核心修复：强制使用数据库中的真实坐标，只有在完全没有坐标时才做极其微小的逻辑排列（0.0001级）
      let lat = Number(item.latitude);
      let lng = Number(item.longitude);
      const hasRealCoord = !isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0;
      
      const baseLat = this.data.partnership?.partner?.latitude || 39.9088;
      const baseLng = this.data.partnership?.partner?.longitude || 116.3975;
      
      // 如果没有真实坐标，我们做一个极其微小的偏移（仅为防止完全重叠），不再是之前的“瞎规划”大偏移
      let finalLat = hasRealCoord ? lat : (baseLat + index * 0.0001);
      let finalLng = hasRealCoord ? lng : (baseLng + index * 0.0001);
      
      // 防重叠抖动逻辑：如果多个地点使用了完全相同的坐标（例如 AI 返回了同一个城市中心点），则微量偏移
      let coordKey = `${finalLat.toFixed(6)},${finalLng.toFixed(6)}`;
      let jitterCount = 0;
      while (usedCoords.has(coordKey) && jitterCount < 10) {
        jitterCount++;
        finalLat += 0.00015; // 每次重合增加约 15 米偏移
        finalLng += 0.00015;
        coordKey = `${finalLat.toFixed(6)},${finalLng.toFixed(6)}`;
      }
      usedCoords.add(coordKey);

      const isFirst = index === 0;
      const isLast = index === sortedLocs.length - 1;

      points.push({
        id: index,
        latitude: finalLat,
        longitude: finalLng,
        title: item.name,
        width: 1,
        height: 1,
        callout: {
          content: (index + 1).toString(), // 显示数字序号 1, 2, 3...
          color: '#ffffff',
          fontSize: 14,
          fontWeight: 'bold',
          borderRadius: 20,
          bgColor: isFirst ? '#00d2ff' : (isLast ? '#ff6b81' : '#00d2ff'),
          padding: 8,
          display: 'ALWAYS',
          textAlign: 'center'
        }
      });
    });

    // 3. 计算总里程
    let totalDist = 0;
    for (let i = 0; i < points.length - 1; i++) {
      totalDist += this.getDistance(points[i].latitude, points[i].longitude, points[i + 1].latitude, points[i + 1].longitude);
    }

    this.setData({
      markers: points,
      totalDistance: totalDist.toFixed(1),
      polyline: [{
        points: points.map(p => ({ latitude: p.latitude, longitude: p.longitude })),
        color: '#00d2ff', // 改为青绿色
        width: 8,
        arrowLine: true,
        borderColor: '#ffffff',
        borderWidth: 1
      }]
    }, () => {
      if (points.length) {
        setTimeout(() => {
          const mapCtx = wx.createMapContext('myMap');
          mapCtx.includePoints({
            padding: [100, 100, 100, 100],
            points: points.map(p => ({ latitude: p.latitude, longitude: p.longitude })),
          });
        }, 300);
      }
    });
  },

  applyMapZoom(points) {
    if (!points || points.length === 0) return;
    const mapCtx = wx.createMapContext('myMap');
    mapCtx.includePoints({
      padding: [150, 100, 150, 100],
      points: points.map(p => ({ latitude: p.latitude, longitude: p.longitude })),
    });
  },

  // 打开添加行程模态框
  openAddModal() {
    this.setData({
      showEditModal: true,
      isAdding: true,
      editingItem: null,
      editingName: '',
      editingTime: '12:00',
      editingDetail: ''
    });
  },

  // 切换行程中的某个地点
  changeItineraryPoint(e) {
    const index = e.currentTarget.dataset.index;
    const item = this.data.customLocs[index]; // 直接从 customLocs 取，因为 UI 现在基于它渲染
    
    this.setData({
      showEditModal: true,
      isAdding: false,
      editingItem: item,
      editingName: item.name,
      editingTime: item.time || '12:00',
      editingDetail: item.detail || ''
    });
  },

  closeEditModal() {
    this.setData({ showEditModal: false, editingItem: null, isAdding: false });
  },

  catchTapModal() {
    // 阻止事件冒泡，不执行任何操作
  },

  onEditNameInput(e) {
    this.setData({ editingName: e.detail.value });
  },

  onEditTimeChange(e) {
    this.setData({ editingTime: e.detail.value });
  },

  onEditDetailInput(e) {
    this.setData({ editingDetail: e.detail.value });
  },

  saveEdit() {
    const { editingItem, editingName, editingTime, editingDetail, isAdding } = this.data;
    if (!editingName.trim()) {
      wx.showToast({ title: '地点不能为空', icon: 'none' });
      return;
    }

    if (isAdding) {
      api.post('/api/plan/locations', {
        name: editingName,
        time: editingTime,
        detail: editingDetail,
        type: 'spot'
      }).then(() => {
        wx.showToast({ title: '已添加', icon: 'success' });
        this.setData({ showEditModal: false, isAdding: false });
        this.loadCustomLocs(); // 只加载地点，不触发全量 AI 规划
      });
    } else {
      api.put(`/api/plan/locations/${editingItem.id}`, {
        name: editingName,
        time: editingTime,
        detail: editingDetail
      }).then(() => {
        wx.showToast({ title: '已保存', icon: 'success' });
        this.setData({ showEditModal: false });
        this.loadCustomLocs(); // 只加载地点
      });
    }
  },

  deleteItineraryItem() {
    const { editingItem } = this.data;
    wx.showModal({
      title: '删除确认',
      content: '确定要移除这个行程环节吗？',
      success: (res) => {
        if (res.confirm) {
          api.delete(`/api/plan/locations/${editingItem.id}`).then(() => {
            wx.showToast({ title: '已删除', icon: 'success' });
            this.setData({ showEditModal: false });
            this.loadCustomLocs(); // 只加载地点
          });
        }
      }
    });
  },

  loadCustomLocs() {
    return api.get('/api/plan/locations').then((res) => {
      const locs = (res.locations || []).sort((a, b) => (a.time || '00:00').localeCompare(b.time || '00:00'));
      this.setData({ customLocs: locs });
      this.updateMap(locs); // 地图根据最新的地点数据实时更新
    });
  },

  onLocInput(e) {
    this.setData({ inputLoc: e.detail.value });
  },

  onTypeChange(e) {
    const idx = e.detail.value;
    this.setData({
      typeIndex: idx,
      locType: this.data.locTypes[idx].value,
    });
  },

  removeLoc(e) {
    const id = e.currentTarget.dataset.id;
    api.delete('/api/plan/locations/' + id).then(() => {
      this.loadCustomLocs();
      this.loadPlan();
    });
  },
});
