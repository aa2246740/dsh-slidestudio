import test from "node:test";
import assert from "node:assert/strict";
import { renderChatMarkdown } from "../public/chat-markdown.js";

test("assistant table, list and emphasis render as semantic safe markup", () => {
  const html = renderChatMarkdown(
    "**两页完成**\n\n| 页 | 内容 |\n|---|---|\n| 1 | <img src=x onerror=alert(1)> |\n| 2 | **正文** |\n\n1. 继续修改\n2. 导出",
  );
  assert.match(html, /<strong>两页完成<\/strong>/);
  assert.match(html, /<table>.*<th>页<\/th>.*<td>1<\/td>/);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /<ol><li>继续修改<\/li><li>导出<\/li><\/ol>/);
  assert.doesNotMatch(html, /\|---/);
});

test("loose ordered lists separated by blank lines stay a single ordered list", () => {
  const html = renderChatMarkdown(
    "第 2 页布局清楚，但有重复。\n\n1. 上半区三块指标重复标题。\n\n2. 下半区四列更像明细。\n\n3. 页脚上方留白偏多。",
  );
  assert.equal(
    html,
    "<p>第 2 页布局清楚，但有重复。</p><ol><li>上半区三块指标重复标题。</li><li>下半区四列更像明细。</li><li>页脚上方留白偏多。</li></ol>",
  );
});

test("interrupted ordered lists preserve their starting number via start attribute", () => {
  const html = renderChatMarkdown("1. 第一点\n\n- 细节 A\n- 细节 B\n\n2. 第二点\n\n补充说明。\n\n3. 第三点\n4. 第四点");
  assert.equal(
    html,
    '<ol><li>第一点</li></ol><ul><li>细节 A</li><li>细节 B</li></ul><ol start="2"><li>第二点</li></ol><p>补充说明。</p><ol start="3"><li>第三点</li><li>第四点</li></ol>',
  );
});

test("markdown auto-numbered loose lists and explicit number jumps render accurately", () => {
  assert.equal(renderChatMarkdown("1. 一\n\n1. 二\n\n1. 三"), "<ol><li>一</li><li>二</li><li>三</li></ol>");
  assert.equal(
    renderChatMarkdown("1. 第一\n\n5. 第五\n6. 第六"),
    '<ol><li>第一</li></ol><ol start="5"><li>第五</li><li>第六</li></ol>',
  );
  assert.equal(
    renderChatMarkdown("2. 第二\n\n1. 重新编号"),
    '<ol start="2"><li>第二</li></ol><ol><li>重新编号</li></ol>',
  );
  assert.equal(renderChatMarkdown("- 甲\n\n- 乙"), "<ul><li>甲</li><li>乙</li></ul>");
});
