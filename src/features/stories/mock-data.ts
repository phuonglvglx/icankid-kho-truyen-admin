import type { Story, StoryBlock, StoryPage } from '@/types/story'

/**
 * DỮ LIỆU MẪU – chỉ dùng cho bước giao diện.
 * Cấu trúc story → pages → blocks giống hệt bảng stories / story_pages / story_blocks
 * nên bước sau chỉ cần thay service để lấy dữ liệu từ Supabase.
 * Hình minh họa do script scripts/generate-illustrations.mjs vẽ ra (public/illustrations).
 */

type BlockDraft =
  | { type: 'text'; content: string }
  | { type: 'image'; imageUrl: string; alt: string }

const illustration = (name: string) => `/illustrations/${name}.svg`
const text = (content: string): BlockDraft => ({ type: 'text', content })
const image = (name: string, alt: string): BlockDraft => ({
  type: 'image',
  imageUrl: illustration(name),
  alt,
})

function buildPages(storyId: string, drafts: BlockDraft[][]): StoryPage[] {
  return drafts.map((blocks, pageIndex) => ({
    pageNumber: pageIndex + 1,
    blocks: blocks.map(
      (block, blockIndex): StoryBlock => ({
        ...block,
        id: `${storyId}-p${pageIndex + 1}-b${blockIndex + 1}`,
        sortOrder: blockIndex,
      }),
    ),
  }))
}

export const mockStories: Story[] = [
  {
    id: 'tho-con-va-cu-ca-rot-vang',
    title: 'Thỏ con và củ cà rốt vàng',
    description: 'Thỏ Bông tìm thấy một củ cà rốt lấp lánh. Liệu bạn ấy sẽ ăn một mình hay chia cho bạn?',
    coverImage: illustration('s1-cover'),
    category: 'animals',
    status: 'published',
    updatedAt: '2026-12-02T08:30:00Z',
    pages: buildPages('tho-con-va-cu-ca-rot-vang', [
      [
        image('s1-1', 'Thỏ Bông đứng trong vườn hoa buổi sáng'),
        text('Sáng nay, Thỏ Bông thức dậy thật sớm. Cậu nhảy chân sáo ra vườn để tìm bữa sáng.'),
        text('Bỗng, Thỏ Bông thấy một thứ gì đó lấp lánh dưới bụi hoa.'),
      ],
      [
        image('s1-2', 'Thỏ Bông nhìn thấy củ cà rốt vàng lấp lánh'),
        text('Đó là một củ cà rốt màu vàng óng ánh! Thỏ Bông chưa từng thấy củ cà rốt nào đẹp đến thế.'),
        text('“Mình sẽ ăn thật ngon!” Thỏ Bông reo lên.'),
      ],
      [
        image('s1-3', 'Vịt Mơ đứng cạnh Thỏ Bông bên hồ nước'),
        text('Đúng lúc ấy, Vịt Mơ chạy tới, bụng réo ùng ục. “Thỏ ơi, mình đói quá!” Vịt Mơ nói nhỏ.'),
        text('Thỏ Bông nhìn củ cà rốt, rồi nhìn bạn. Cậu mỉm cười.'),
      ],
      [
        image('s1-4', 'Thỏ Bông và Vịt Mơ chia nhau củ cà rốt'),
        text('Thỏ Bông bẻ củ cà rốt làm đôi. “Chúng mình cùng ăn nhé!”'),
        text('Hai bạn cùng ăn và thấy củ cà rốt ngọt hơn bao giờ hết. Có bạn cùng chia sẻ, niềm vui sẽ nhân đôi.'),
      ],
    ]),
  },
  {
    id: 'rua-con-cham-ma-chac',
    title: 'Rùa con chậm mà chắc',
    description: 'Rùa Nâu đi rất chậm nhưng không bao giờ bỏ cuộc. Cuộc thi chạy hôm nay sẽ ra sao nhỉ?',
    coverImage: illustration('s2-cover'),
    category: 'lessons',
    status: 'published',
    updatedAt: '2026-12-01T14:00:00Z',
    pages: buildPages('rua-con-cham-ma-chac', [
      [
        image('s2-1', 'Rùa Nâu đi chậm rãi trong rừng, Thỏ Bông đứng nhìn'),
        text('Rùa Nâu rất thích chạy thi. Nhưng bạn ấy đi chậm lắm, mỗi bước chỉ nhích một chút xíu.'),
        text('Các bạn trong rừng cười: “Rùa ơi, bạn chậm quá!”'),
      ],
      [
        image('s2-2', 'Rùa Nâu và Thỏ Bông chuẩn bị thi chạy'),
        text('Rùa Nâu không buồn lâu. “Mình sẽ đi từng bước, không bỏ cuộc!” bạn ấy nói.'),
        text('Hôm sau, Thỏ Bông rủ Rùa thi chạy đến chân đồi hoa.'),
      ],
      [
        image('s2-3', 'Thỏ Bông đã chạy xa còn Rùa Nâu vẫn đều bước'),
        text('Thỏ phóng vèo một đoạn rồi nằm xuống nghỉ ngơi.'),
        text('Rùa vẫn đều đều bước đi, bước đi, bước đi…'),
      ],
      [
        image('s2-4', 'Rùa Nâu về đích bên lá cờ đỏ'),
        text('Khi Thỏ tỉnh dậy, Rùa đã chạm vạch đích! Mọi người vỗ tay thật to.'),
        text('Từ đó ai cũng nhớ: chậm mà chắc, kiên trì sẽ thành công.'),
      ],
    ]),
  },
  {
    id: 'voi-con-biet-chia-se',
    title: 'Voi con biết chia sẻ',
    description: 'Voi Bông có một giỏ táo đỏ thật to. Khi gặp Gấu Nâu đang đói, Voi Bông sẽ làm gì?',
    coverImage: illustration('s3-cover'),
    category: 'lessons',
    status: 'published',
    updatedAt: '2026-11-28T10:15:00Z',
    pages: buildPages('voi-con-biet-chia-se', [
      [
        image('s3-1', 'Voi Bông ôm giỏ táo đỏ đi dạo'),
        text('Voi Bông có một giỏ táo đỏ thật to. Cậu ôm giỏ táo đi dạo, lòng vui phơi phới.'),
      ],
      [
        image('s3-2', 'Voi Bông gặp Gấu Nâu đang ngồi buồn'),
        text('Trên đường, Voi Bông gặp Gấu Nâu đang ngồi buồn. “Bạn sao thế?”'),
        text('“Mình quên mang đồ ăn trưa rồi,” Gấu Nâu thở dài.'),
      ],
      [
        image('s3-3', 'Voi Bông đưa táo cho Gấu Nâu'),
        text('Voi Bông chợt nhớ lời mẹ: “Chia sẻ cho người khác sẽ mang lại niềm vui.”'),
        text('Cậu đưa cho Gấu hai quả táo to nhất.'),
      ],
      [
        image('s3-4', 'Voi Bông và Gấu Nâu cùng ăn táo'),
        text('Gấu Nâu cảm ơn rối rít. Hai bạn ngồi cùng ăn táo dưới gốc cây.'),
        text('Voi Bông thấy lòng mình ấm áp lạ.'),
      ],
    ]),
  },
  {
    id: 'meo-phi-hanh-gia',
    title: 'Mèo phi hành gia',
    description: 'Một đêm nọ, chiếc tàu vũ trụ nhỏ xuất hiện trước cửa nhà Mèo Mướp. Chuyến phiêu lưu bắt đầu!',
    coverImage: illustration('s4-cover'),
    category: 'adventure',
    status: 'published',
    updatedAt: '2026-11-25T19:45:00Z',
    pages: buildPages('meo-phi-hanh-gia', [
      [
        image('s4-1', 'Mèo Mướp đứng cạnh chiếc tàu vũ trụ dưới trăng'),
        text('Mèo Mướp luôn mơ được bay lên vũ trụ.'),
        text('Một đêm, chiếc tàu nhỏ của bạn ấy xuất hiện ngay trước cửa nhà.'),
      ],
      [
        image('s4-2', 'Tàu vũ trụ bay giữa các vì sao'),
        text('Vút! Tàu bay lên cao, qua những đám mây, qua cả mặt trăng sáng bạc.'),
      ],
      [
        image('s4-3', 'Mèo Mướp đứng trên hành tinh tím cùng các ngôi sao nhảy múa'),
        text('Mèo Mướp đáp xuống một hành tinh màu tím.'),
        text('Ở đó có những ngôi sao nhỏ nhảy múa như đom đóm.'),
      ],
      [
        image('s4-4', 'Mèo Mướp vẫy tay chào các vì sao'),
        text('Mèo Mướp vẫy tay chào các vì sao rồi bay về nhà.'),
        text('Dưới chăn ấm, bạn ấy mỉm cười: đó là một giấc mơ thật đẹp.'),
      ],
    ]),
  },
  {
    id: 'be-mai-va-khu-vuon-than-ky',
    title: 'Bé Mai và khu vườn thần kỳ',
    description: 'Người ta kể rằng, vào sáng sớm, những bông hoa trong vườn bà ngoại biết nói chuyện.',
    coverImage: illustration('s5-cover'),
    category: 'fairy-tale',
    status: 'published',
    updatedAt: '2026-11-20T07:00:00Z',
    pages: buildPages('be-mai-va-khu-vuon-than-ky', [
      [
        image('s5-1', 'Bé Mai đứng trong khu vườn nhỏ sau nhà bà ngoại'),
        text('Sau nhà bà ngoại có một khu vườn nhỏ.'),
        text('Bé Mai nghe nói, vào buổi sáng sớm, những đóa hoa sẽ biết nói chuyện.'),
      ],
      [
        image('s5-2', 'Một bông hoa vàng biết cười chào Bé Mai'),
        text('Sáng hôm sau, Mai dậy thật sớm và nhẹ nhàng bước vào vườn.'),
        text('“Chào Mai!” – một bông hoa vàng thì thầm.'),
      ],
      [
        image('s5-3', 'Bé Mai lắng nghe những bông hoa kể chuyện'),
        text('Hoa kể cho Mai nghe: chỉ cần tưới nước mỗi ngày và nói lời dịu dàng, khu vườn sẽ luôn nở rộ.'),
      ],
      [
        image('s5-4', 'Khu vườn rực rỡ dưới cầu vồng'),
        text('Từ đó, ngày nào Mai cũng chăm vườn.'),
        text('Khu vườn rực rỡ sắc màu, và ai đi qua cũng mỉm cười.'),
      ],
    ]),
  },
  {
    id: 'vit-con-tim-me',
    title: 'Vịt con tìm mẹ',
    description: 'Vịt Mơ mải đuổi theo bướm vàng nên lạc mất mẹ. Ai sẽ giúp bé vịt tìm lại mẹ đây?',
    coverImage: illustration('s6-cover'),
    category: 'animals',
    status: 'published',
    updatedAt: '2026-11-15T16:20:00Z',
    pages: buildPages('vit-con-tim-me', [
      [
        image('s6-1', 'Vịt Mơ đuổi theo chú bướm vàng'),
        text('Vịt Mơ mải đuổi theo chú bướm vàng, đến khi nhìn lại thì mẹ và các anh chị đã đi đâu mất.'),
      ],
      [
        image('s6-2', 'Vịt Mơ đứng một mình bên hồ nước'),
        text('Vịt Mơ òa khóc. “Quạc quạc… mẹ ơi, mẹ ở đâu?”'),
        text('Tiếng khóc nhỏ vang lên bên hồ nước.'),
      ],
      [
        image('s6-3', 'Thỏ Bông đến giúp Vịt Mơ'),
        text('Thỏ Bông nghe thấy, liền chạy đến. “Đừng sợ, mình sẽ giúp bạn!”'),
        text('Hai bạn cùng đi dọc bờ hồ tìm mẹ.'),
      ],
      [
        image('s6-4', 'Vịt Mơ chạy ùa vào lòng Vịt mẹ'),
        text('Kia rồi! Vịt mẹ đang gọi con. Vịt Mơ chạy ùa vào lòng mẹ.'),
        text('“Từ nay con sẽ luôn đi cạnh mẹ!”'),
      ],
    ]),
  },
  {
    id: 'gau-con-ngu-dong',
    title: 'Gấu con ngủ đông',
    description: 'Mùa đông đến, Gấu Nâu tìm một hang ấm để ngủ thật ngon.',
    coverImage: illustration('s7-cover'),
    category: 'animals',
    status: 'review',
    updatedAt: '2026-12-06T09:10:00Z',
    pages: buildPages('gau-con-ngu-dong', [
      [
        image('s7-1', 'Gấu Nâu vươn vai ngáp dài trong rừng'),
        text('Mùa đông đến, trời lạnh buốt. Gấu Nâu vươn vai ngáp dài, tìm một hang động ấm áp.'),
      ],
      [
        image('s7-2', 'Gấu Nâu ngủ ngon dưới bầu trời đêm'),
        text('Gấu cuộn tròn trong chiếc chăn lá. Chẳng mấy chốc, bạn ấy đã ngáy khò khò.'),
      ],
    ]),
  },
  {
    id: 'be-na-va-cau-vong',
    title: 'Bé Na và cầu vồng',
    description: 'Bản nháp: chưa có nội dung. Admin có thể thêm trang thủ công hoặc tải PDF.',
    coverImage: illustration('s8-cover'),
    category: 'fairy-tale',
    status: 'draft',
    updatedAt: '2026-12-07T11:00:00Z',
    pages: [],
  },
  {
    id: 'gau-con-tim-mat-ong',
    title: 'Gấu con tìm mật ong',
    description: 'PDF đang được trích xuất văn bản và hình ảnh.',
    coverImage: illustration('s9-cover'),
    category: 'adventure',
    status: 'processing',
    updatedAt: '2026-12-08T08:05:00Z',
    pages: [],
  },
]
