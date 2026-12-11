// 關於 / Roadmap / 正式版架構圖 — Round 2. Pure HTML string; styles in css/r2-catalog.css.

const node = (x, y, w, h, title, sub, cls = '') => {
  const cy = y + h / 2, cx = x + w / 2;
  return `<g class="r2-n ${cls}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/>` +
    (sub
      ? `<text x="${cx}" y="${cy - 3}" class="t1" text-anchor="middle">${title}</text><text x="${cx}" y="${cy + 15}" class="t2" text-anchor="middle">${sub}</text>`
      : `<text x="${cx}" y="${cy + 5}" class="t1" text-anchor="middle">${title}</text>`) + '</g>';
};
const arrow = d => `<path d="${d}" class="r2-ar" marker-end="url(#r2-arr)"/>`;

const diagram = `
<svg class="r2-arch" viewBox="0 0 960 500" width="100%" role="img" aria-label="正式版系統架構圖" xmlns="http://www.w3.org/2000/svg">
  <defs><marker id="r2-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="currentColor"/></marker></defs>
  <text x="110" y="22" class="col" text-anchor="middle">資料來源</text>
  <text x="335" y="22" class="col" text-anchor="middle">接收</text>
  <text x="570" y="22" class="col" text-anchor="middle">儲存與處理</text>
  <text x="835" y="22" class="col" text-anchor="middle">應用與服務</text>
  ${node(20, 50, 180, 64, 'IoT Gateway', 'LoRaWAN／4G／RS-485')}
  ${node(20, 140, 180, 64, '人工測量', '全測站／GNSS／水準')}
  ${node(20, 230, 180, 64, 'UAV／光達掃描', '點雲、正射影像、模型')}
  ${node(250, 95, 170, 100, '資料接收 API', 'MQTT／HTTPS・驗證・驗算', 'hl')}
  ${node(470, 40, 200, 80, 'PostgreSQL', 'PostGIS + TimescaleDB', 'db')}
  ${node(470, 170, 200, 70, '物件儲存', '點雲／模型／影像', 'db')}
  ${node(470, 280, 200, 60, '3D Tiles 轉檔', '切片・座標轉換')}
  ${node(730, 30, 210, 70, '通知服務', 'LINE／Email／簡訊')}
  ${node(730, 120, 210, 70, 'AI 服務', 'LLM・RAG・異常偵測')}
  ${node(730, 250, 210, 90, 'Web 前端', '2D 地圖／3D 數位孿生', 'hl')}
  ${arrow('M200 82 L250 125')}
  ${arrow('M200 172 L250 165')}
  ${arrow('M200 262 L470 225')}
  ${arrow('M420 125 L470 80')}
  ${arrow('M420 165 L470 195')}
  ${arrow('M570 240 L570 280')}
  <path d="M670 80 H700 V285" class="r2-ar"/>
  ${arrow('M700 65 H730')}
  ${arrow('M700 155 H730')}
  ${arrow('M700 285 H730')}
  ${arrow('M670 310 H730')}
  <rect x="20" y="380" width="920" height="100" rx="12" class="r2-band"/>
  <text x="38" y="404" class="col" text-anchor="start">部署環境（擇一）</text>
  ${node(40, 416, 430, 50, 'AWS 雲端', 'VPC・ALB・ECS／EKS・RDS・S3・CloudFront', 'dep')}
  ${node(490, 416, 430, 50, '政府雲／地端機房', 'Kubernetes・自建 PostgreSQL・MinIO', 'dep')}
</svg>`;

const done = 'r2-rm-item done', todo = 'r2-rm-item todo';
export const aboutHtml = `
<div class="r2-about">
  <section class="r2-card r2-ab-sec">
    <h2 class="r2-h">GeoTwin 監測雲 <span class="r2-badge-demo">示範資料</span></h2>
    <p class="r2-ab-lead">結合「<b>監測資料庫</b>」、「<b>數位孿生</b>」與「<b>AI</b>」的工程安全監測平台：把自動化儀器、人工測量、空拍點雲與外部開放資料放在同一張圖上，
    從即時警報到事後報表一站完成。本站所有資料皆為示範用途，外部圖資標示為示意。</p>
    <div class="r2-ab-pillars">
      <div><b>監測資料庫</b><span>儀器時序、人工測量期別、XYZ 變化量與資料資產集中管理。</span></div>
      <div><b>數位孿生</b><span>3D 點雲、模型與外部圖資疊合，沿線飛行、剖面與變化量檢視。</span></div>
      <div><b>AI 助理</b><span>以自然語言查詢測點、警報與趨勢，並產生圖表與表格。</span></div>
    </div>
  </section>

  <section class="r2-card r2-ab-sec">
    <h3 class="r2-h3">開發路線圖</h3>
    <div class="r2-rm">
      <div class="r2-rm-col"><div class="r2-rm-t">Round 1 <span class="r2-pill ok">已完成</span></div>
        <ul>${['監測儀表板', '警報與通知規則', '測量資料庫', '報表產出'].map(s => `<li class="${done}">${s}</li>`).join('')}</ul></div>
      <div class="r2-rm-col"><div class="r2-rm-t">Round 2 <span class="r2-pill ok">已完成</span></div>
        <ul>${['3D 數位孿生', '資料資產庫', 'AI 助理'].map(s => `<li class="${done}">${s}</li>`).join('')}</ul></div>
      <div class="r2-rm-col"><div class="r2-rm-t">下一步 <span class="r2-pill plan">規劃中</span></div>
        <ul>${['正式介接開放資料（地調中心／國土署／氣象署）', '接入正式 LLM 服務', '行動 App（現場巡檢與推播）', 'BIM／IFC 模型整合'].map(s => `<li class="${todo}">${s}</li>`).join('')}</ul></div>
    </div>
  </section>

  <section class="r2-card r2-ab-sec">
    <h3 class="r2-h3">正式版系統架構</h3>
    <p class="r2-muted" style="margin:0 0 10px">示範版為純前端靜態網站；正式版建議採下列架構，可部署於 AWS，或依機關需求採政府雲／地端。</p>
    <div class="r2-arch-wrap">${diagram}</div>
  </section>
</div>`;

export function mountAbout(container) {
  container.innerHTML = aboutHtml;
  return { destroy() { container.innerHTML = ''; } };
}
